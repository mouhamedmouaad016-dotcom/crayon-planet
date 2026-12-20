'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCart } from '../../../lib/cart';
import { firstUrl } from '../../../lib/text';

export default function BuyButtons({ product }) {
  const { ids, add } = useCart();
  const router = useRouter();
  const [added, setAdded] = useState(false);
  const inCart = ids.includes(product.id);
  const isFree = !Number(product.price);

  // المنتج المجاني لا يمر بالسلة ولا بالدفع إطلاقًا (بوابة الدفع ترفض
  // إجمالي صفر): زر واحد واضح يفتح رابط التحميل/التجريبية مباشرة.
  if (isFree) {
    const url = firstUrl(product.description);
    return (
      <div>
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-yellow inline-block">
            🎁 حمّلي مجاناً الآن
          </a>
        ) : (
          <p className="bg-brand-soft rounded-xl p-3 text-sm">
            🎁 هذا المنتج مجاني. رابط التحميل موجود في الوصف أعلاه، وإن لم يظهر لك تواصلي معنا وسنرسله لك.
          </p>
        )}
        <p className="text-sm text-gray-500 mt-2">دون دفع ودون إتمام طلب — يفتح الرابط مباشرة.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button
          className="btn btn-yellow"
          onClick={() => { add(product.id); router.push('/checkout'); }}
        >
          اشترِ الآن
        </button>
        <button
          className="btn btn-ghost"
          onClick={() => { add(product.id); setAdded(true); }}
        >
          {inCart ? 'في السلة ✓' : 'أضف إلى السلة'}
        </button>
      </div>
      {(added || inCart) && (
        <p className="mt-2 text-sm font-bold text-green-700" role="status">
          ✓ أُضيف إلى سلتك.{' '}
          <Link href="/checkout" className="text-brand-blue underline">إتمام الطلب الآن</Link>
          {' '}أو{' '}
          <Link href="/shop" className="text-brand-blue underline">متابعة التسوّق</Link>
        </p>
      )}
    </div>
  );
}
