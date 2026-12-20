'use client';
import { useEffect, useMemo, useState } from 'react';
import { supabaseBrowser } from '../../../lib/supabaseClient';
import Empty from '../../../components/Empty';

// صفحة الإحصائيات: تجمع بيانات الطلبات الموجودة أصلًا في Supabase
// (orders: items [{product_id, name, price}], total, status, created_at)
// وتعرض أعدادًا تجميعية فقط — لا أسماء ولا بريد عملاء هنا.
// الحالات الناجحة هي Paid وDelivered كما في باقي اللوحة.
const SUCCESS = ['Paid', 'Delivered'];
const VERCEL_ANALYTICS =
  'https://vercel.com/mouhamedmouaad016-7423/crayon-planet-nextjs-fixed/analytics';

function money(n) {
  return Number(n || 0).toLocaleString('ar-DZ') + ' د.ج';
}

function Card({ label, value, sub }) {
  return (
    <div className="border-2 border-brand-line rounded-2xl p-4 bg-white">
      <div className="text-sm text-gray-500">{label}</div>
      <div className="text-2xl font-extrabold text-brand-blue mt-1">{value}</div>
      {sub && <div className="text-sm text-gray-500 mt-1">{sub}</div>}
    </div>
  );
}

export default function AdminStats() {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    supabaseBrowser()
      .from('orders')
      .select('id, items, total, status, created_at')
      .order('created_at', { ascending: false })
      .then(({ data, error: err }) => {
        if (err) setError('تعذّر تحميل الطلبات. تأكدي من تسجيل دخولك كمديرة ثم حدّثي الصفحة.');
        setOrders(data || []);
      });
  }, []);

  const stats = useMemo(() => {
    const list = orders || [];
    const ok = list.filter((o) => SUCCESS.includes(o.status));
    const sum = (arr) => arr.reduce((s, o) => s + Number(o.total || 0), 0);
    const since = (days) => {
      const from = Date.now() - days * 24 * 60 * 60 * 1000;
      return ok.filter((o) => new Date(o.created_at).getTime() >= from);
    };
    const byStatus = (status) => list.filter((o) => o.status === status).length;

    const perProduct = new Map();
    for (const o of list) {
      const success = SUCCESS.includes(o.status);
      for (const item of o.items || []) {
        const key = item.product_id || item.name || 'غير معروف';
        const row = perProduct.get(key) || {
          key,
          name: item.name || 'منتج غير معروف',
          orders: 0,
          successful: 0,
          revenue: 0,
        };
        row.orders += 1;
        if (success) {
          row.successful += 1;
          row.revenue += Number(item.price || 0);
        }
        perProduct.set(key, row);
      }
    }

    const last7 = since(7);
    const last30 = since(30);
    return {
      total: list.length,
      successful: ok.length,
      revenue: sum(ok),
      pending: byStatus('Pending'),
      failed: byStatus('Failed'),
      cancelled: byStatus('Cancelled'),
      successRate: list.length ? Math.round((ok.length / list.length) * 100) : 0,
      last7Count: last7.length,
      last7Revenue: sum(last7),
      last30Count: last30.length,
      last30Revenue: sum(last30),
      products: [...perProduct.values()].sort((a, b) => b.revenue - a.revenue || b.successful - a.successful),
    };
  }, [orders]);

  if (orders === null) return <p className="text-gray-400">جارٍ التحميل…</p>;

  return (
    <div>
      <h3 className="mb-3">📊 إحصائيات المتجر</h3>
      {error && <p className="text-red-600 text-sm mb-3">{error}</p>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <Card label="إجمالي الطلبات" value={stats.total} sub={`نسبة النجاح ${stats.successRate}٪`} />
        <Card label="طلبات ناجحة (مدفوعة/مُسلَّمة)" value={stats.successful} />
        <Card label="إجمالي المداخيل" value={money(stats.revenue)} sub="من الطلبات الناجحة فقط" />
        <Card
          label="قيد الانتظار / فاشلة / ملغاة"
          value={`${stats.pending} / ${stats.failed} / ${stats.cancelled}`}
        />
        <Card label="آخر 7 أيام" value={`${stats.last7Count} طلب ناجح`} sub={money(stats.last7Revenue)} />
        <Card label="آخر 30 يومًا" value={`${stats.last30Count} طلب ناجح`} sub={money(stats.last30Revenue)} />
      </div>

      <div className="bg-brand-soft rounded-2xl p-4 mb-4">
        <b>👀 زيارات المتجر</b>
        <p className="text-sm text-gray-600 mt-1">
          عدد الزوار ومشاهدات الصفحات يظهران في Vercel Analytics. زيارات كل منتج تظهر هناك
          بمسار صفحته (‏/product/…‎) لا باسمه، وانتبهي أن زياراتك أنت لصفحات الإدارة محسوبة ضمنها.
        </p>
        <a
          href={VERCEL_ANALYTICS}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-yellow inline-block mt-2"
        >
          فتح إحصائيات الزيارات في Vercel
        </a>
      </div>

      <h3 className="mb-2">المبيعات لكل منتج</h3>
      {stats.products.length ? (
        <div className="overflow-x-auto border-2 border-brand-line rounded-2xl">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-brand-soft text-start">
                <th className="p-3 text-start">المنتج</th>
                <th className="p-3 text-start">كل الطلبات</th>
                <th className="p-3 text-start">طلبات ناجحة</th>
                <th className="p-3 text-start">المداخيل</th>
              </tr>
            </thead>
            <tbody>
              {stats.products.map((row) => (
                <tr key={row.key} className="border-t border-brand-line">
                  <td className="p-3 font-bold">{row.name}</td>
                  <td className="p-3">{row.orders}</td>
                  <td className="p-3">{row.successful}</td>
                  <td className="p-3 font-bold text-brand-blue">{money(row.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="لا توجد طلبات بعد" sub="ستظهر مبيعات كل منتج هنا فور استلام أول طلب." />
      )}
      <p className="text-xs text-gray-400 mt-3">
        ملاحظة: الطلبات التجريبية القديمة محسوبة ضمن هذه الأعداد ما دامت موجودة في قائمة الطلبات.
      </p>
    </div>
  );
}
