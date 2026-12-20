import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '../../../../lib/supabaseServer';
import { verifySignature } from '../../../../lib/chargily';
import { sendPaymentFailedEmail, sendOwnerAlertEmail } from '../../../../lib/email';
import { makeDeliverer } from '../../../../lib/deliveryServer';
import { checkAmount, isDuplicateEventError } from '../../../../lib/payment';

// تنبيه صاحبة المتجر عند أي تعثر بعد الدفع. فشل التنبيه نفسه لا يكسر
// منطق الرد على Chargily أبدًا — يُسجَّل فقط.
async function alertOwner(order, reason) {
  try {
    const sent = await sendOwnerAlertEmail(order, reason);
    if (sent?.skipped || sent?.error) {
      console.error('OWNER ALERT NOT SENT:', {
        orderId: order?.id,
        skipped: !!sent?.skipped,
        message: sent?.error?.message || null,
      });
    }
  } catch (error) {
    console.error('OWNER ALERT EXCEPTION:', {
      orderId: order?.id,
      message: error?.message,
    });
  }
}

export async function POST(req) {
  const secret = process.env.CHARGILY_SECRET_KEY;
  if (!secret) {
    console.error('CHARGILY_SECRET_KEY is missing');
    return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get('signature') || '';

  let valid = false;
  try {
    valid = !!signature && verifySignature(rawBody, signature, secret);
  } catch (error) {
    console.error('Webhook signature verification error:', error?.message);
    valid = false;
  }
  if (!valid) {
    console.error('WEBHOOK REJECTED: invalid signature');
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch (error) {
    console.error('Invalid webhook JSON:', error?.message);
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  console.log('WEBHOOK RECEIVED:', {
    type: event?.type,
    id: event?.id,
    checkoutId: event?.data?.id,
  });

  const admin = supabaseAdmin();
  const checkout = event?.data;
  const orderId = checkout?.metadata?.order_id;

  // Prevent duplicate webhook processing. عند فشل التسليم نحذف صف الحدث
  // ونرد 500 حتى يعيد Chargily الإرسال فيُعالج الحدث نفسه من جديد.
  const eventId =
    event?.id || `${event?.data?.id || 'unknown'}:${event?.type || 'unknown'}`;

  const deleteEvent = async () => {
    const { error } = await admin.from('webhook_events').delete().eq('id', eventId);
    if (error) {
      console.error('webhook_events delete failed:', {
        eventId,
        message: error.message,
        code: error.code,
      });
    }
  };

  const { error: duplicateError } = await admin
    .from('webhook_events')
    .insert({
      id: eventId,
      event_type: event?.type || 'unknown',
      payload: event,
    });

  if (duplicateError) {
    if (isDuplicateEventError(duplicateError)) {
      console.log('Duplicate webhook ignored:', eventId);
      // إن كان الحدث المكرر دفعة ناجحة وطلبها ما يزال Paid دون تسليم
      // (انهيار سابق بين التسجيل والمعالجة)، ننبّه صاحبة المتجر بدل الصمت.
      if (event?.type === 'checkout.paid' && orderId) {
        const { data: stuck } = await admin
          .from('orders')
          .select('*')
          .eq('id', orderId)
          .maybeSingle();
        if (stuck && stuck.status === 'Paid') {
          await alertOwner(stuck, 'duplicate_paid_event_order_still_paid_not_delivered');
        }
      }
      return NextResponse.json({ ok: true, duplicate: true });
    }
    console.error('webhook_events insert failed (NOT a duplicate):', {
      code: duplicateError.code,
      message: duplicateError.message,
    });
    // 500 so Chargily retries later.
    return NextResponse.json(
      { ok: false, error: 'webhook_event_record_failed' },
      { status: 500 }
    );
  }

  if (!orderId) {
    console.error('Webhook missing order_id');
    return NextResponse.json(
      { ok: false, error: 'missing_order_id' },
      { status: 400 }
    );
  }

  const { data: order, error: orderError } = await admin
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .maybeSingle();

  if (orderError) {
    console.error('Order lookup error:', {
      message: orderError.message,
      code: orderError.code,
    });
    await deleteEvent();
    return NextResponse.json(
      { ok: false, error: 'order_lookup_failed' },
      { status: 500 }
    );
  }

  if (!order) {
    console.error('Order not found:', orderId);
    return NextResponse.json({ ok: true, ignored: 'order_not_found' });
  }

  console.log('ORDER FOUND:', { orderId: order.id, status: order.status });

  // Delivered نهائية: أي حدث لاحق (مكرر أو متأخر) يُتجاهل دون بريد جديد.
  if (order.status === 'Delivered') {
    return NextResponse.json({ ok: true, already: 'Delivered' });
  }

  // ---- Successful payment ----
  if (event.type === 'checkout.paid') {
    const amountCheck = checkAmount(order, checkout);

    if (!amountCheck.ok) {
      console.error('PAYMENT HELD - amount/currency mismatch:', {
        orderId,
        reason: amountCheck.reason,
        expected: amountCheck.expected ?? null,
        paid: amountCheck.paid ?? null,
      });
      const { error: flagError } = await admin
        .from('orders')
        .update({ payment_flag: amountCheck.reason })
        .eq('id', orderId);
      if (flagError) {
        console.error('payment_flag write failed:', {
          orderId,
          message: flagError.message,
          code: flagError.code,
        });
      }
      await alertOwner(order, `amount_mismatch_hold:${amountCheck.reason}`);
      return NextResponse.json({ ok: true, held: amountCheck.reason });
    }

    if (amountCheck.unverified) {
      console.warn('Chargily event has no amount - proceeding (signature verified):', { orderId });
    }

    // نحتفظ برمز التحميل الموجود عند إعادة المعالجة حتى تبقى الروابط
    // المرسلة سابقًا صالحة.
    const downloadToken = order.download_token || crypto.randomUUID();

    if (order.status !== 'Paid') {
      // الدفعة الناجحة تتغلب على Failed/Cancelled المتأخرة: المال وصل فعلاً.
      const { data: updatedRows, error: paidError } = await admin
        .from('orders')
        .update({
          status: 'Paid',
          payment_ref: checkout?.id || null,
          download_token: downloadToken,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId)
        .in('status', ['Pending', 'Failed', 'Cancelled'])
        .select('id');

      if (paidError) {
        console.error('Failed to update order to Paid:', {
          message: paidError.message,
          code: paidError.code,
        });
        await alertOwner(order, `paid_status_update_failed:${paidError.message || paidError.code || 'unknown'}`);
        await deleteEvent();
        return NextResponse.json(
          { ok: false, error: 'order_update_failed' },
          { status: 500 }
        );
      }

      if (!updatedRows || updatedRows.length === 0) {
        // معالجة متوازية سبقتنا؛ نتيجتها هي الحاسمة.
        console.log('Order no longer transitionable, skipping:', orderId);
        return NextResponse.json({ ok: true, already: 'processed' });
      }
    } else if (!order.download_token) {
      const { error: tokenError } = await admin
        .from('orders')
        .update({ download_token: downloadToken, updated_at: new Date().toISOString() })
        .eq('id', orderId)
        .eq('status', 'Paid')
        .is('download_token', null);
      if (tokenError) {
        console.error('Failed to set download token:', {
          message: tokenError.message,
          code: tokenError.code,
        });
        await alertOwner(order, `download_token_update_failed:${tokenError.message || tokenError.code || 'unknown'}`);
        await deleteEvent();
        return NextResponse.json(
          { ok: false, error: 'order_update_failed' },
          { status: 500 }
        );
      }
    }

    console.log('WEBHOOK PAYMENT PROCESSED:', { orderId });

    // التسليم: الفشل يبقي الطلب Paid (لا Pending أبدًا) ويرد 500 بعد حذف
    // صف الحدث حتى يعيد Chargily المحاولة، مع تنبيه فوري لصاحبة المتجر.
    // إعادة المحاولة ترسل بريد التحميل كاملاً من جديد (حتى في التسليم
    // الجزئي) — أبسط وأضمن من تتبع كل منتج على حدة.
    let result = null;
    try {
      const freshOrder = {
        ...order,
        status: 'Paid',
        payment_ref: checkout?.id || order.payment_ref || null,
        download_token: downloadToken,
      };
      result = await makeDeliverer(admin)(freshOrder);
    } catch (error) {
      console.error('DELIVERY EXCEPTION:', { orderId, message: error?.message });
      result = { complete: false, reason: `delivery_exception:${error?.message || 'unknown'}` };
    }

    const delivered = !!result?.complete;

    if (delivered) {
      const deliveredAt = Date.now();
      const followups = [
        {
          order_id: orderId,
          customer_email: order.customer_email,
          sequence_step: 1,
          scheduled_at: new Date(deliveredAt + 24 * 60 * 60 * 1000).toISOString(),
          status: 'pending',
        },
        {
          order_id: orderId,
          customer_email: order.customer_email,
          sequence_step: 2,
          scheduled_at: new Date(deliveredAt + 3 * 24 * 60 * 60 * 1000).toISOString(),
          status: 'pending',
        },
      ];

      const { error: followupError } = await admin
        .from('followup_emails')
        .upsert(followups, {
          onConflict: 'order_id,sequence_step',
          ignoreDuplicates: true,
        });

      if (followupError) {
        console.error('Follow-up scheduling failed:', {
          orderId,
          message: followupError.message,
        });
      } else {
        console.log('FOLLOW-UPS SCHEDULED:', { orderId });
      }

      console.log('DELIVERY SUCCESS:', { orderId });
    } else {
      console.error('DELIVERY FAILED: order stays Paid, asking Chargily to retry', {
        orderId,
        reason: result?.reason || null,
      });
    }

    const { error: customerError } = await admin
      .from('customers')
      .upsert(
        { email: order.customer_email, name: order.customer_name },
        { onConflict: 'email' }
      );
    if (customerError) {
      console.error('Customer update error:', {
        message: customerError.message,
        code: customerError.code,
      });
    }

    if (!delivered) {
      await alertOwner(
        { ...order, status: 'Paid' },
        result?.reason || 'delivery_failed'
      );
      await deleteEvent();
      return NextResponse.json(
        { ok: false, error: 'delivery_failed', status: 'Paid' },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, status: 'Delivered' });
  }

  // ---- Failed / cancelled / expired ----
  // لا تلمس إلا طلبًا Pending: حدث متأخر من جلسة دفع ثانية لا يلغي طلبًا
  // مدفوعًا أو فاشلاً أصلاً.
  if (
    event.type === 'checkout.failed' ||
    event.type === 'checkout.canceled' ||
    event.type === 'checkout.expired'
  ) {
    const nextStatus = event.type === 'checkout.failed' ? 'Failed' : 'Cancelled';

    if (order.status !== 'Pending') {
      console.log('Late non-paid event ignored:', {
        orderId,
        status: order.status,
        type: event.type,
      });
      return NextResponse.json({ ok: true, already: order.status });
    }

    const { data: rows, error: updateError } = await admin
      .from('orders')
      .update({
        status: nextStatus,
        payment_ref: checkout?.id || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('status', 'Pending')
      .select('id');

    if (updateError) {
      console.error('Failed to update order status:', {
        orderId,
        message: updateError.message,
        code: updateError.code,
      });
      await deleteEvent();
      return NextResponse.json(
        { ok: false, error: 'order_update_failed' },
        { status: 500 }
      );
    }

    if (rows && rows.length > 0 && nextStatus === 'Failed') {
      try {
        await sendPaymentFailedEmail(order);
      } catch (error) {
        console.error('Failed payment email error:', { message: error?.message });
      }
    }
    return NextResponse.json({ ok: true, status: nextStatus });
  }

  console.log('Unhandled Chargily event:', event.type);
  return NextResponse.json({ ok: true, ignored: event.type });
}
