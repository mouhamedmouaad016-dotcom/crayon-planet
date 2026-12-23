import Link from 'next/link';
import { supabaseServer } from '../lib/supabaseServer';
import ProductCard from '../components/ProductCard';
import Empty from '../components/Empty';

export const revalidate = 0;

// تطبيقات الأبطال الثلاثة في صدارة الواجهة: الأم تدخل من أجلها من الترويج
// فتراها أولاً، ثم تكتشف باقي المنتجات وهي تتصفح.
const TRILOGY_IDS = [
  'ba873967-cf05-44ac-a13a-354f214e584d', // بطل التميّز
  'fc0a6fea-5d3f-4c95-87a3-373ed9bca219', // بطل اللغات
  '83af88dd-8463-45f6-857f-00e6d22368f3', // بطل الإبداع
];

export default async function Home() {
  const supabase = supabaseServer();
  const [{ data: products }, { data: categories }, { data: featured }, { data: trilogyRaw }] = await Promise.all([
    supabase.from('products').select('*, categories(name, slug)').eq('published', true).order('created_at', { ascending: false }),
    supabase.from('categories').select('*').order('sort'),
    supabase.from('products').select('*, categories(name)').eq('published', true).eq('featured', true).limit(4),
    supabase.from('products').select('*, categories(name)').eq('published', true).in('id', TRILOGY_IDS),
  ]);
  const trilogy = TRILOGY_IDS
    .map((id) => (trilogyRaw || []).find((p) => p.id === id))
    .filter(Boolean);const { data: { user } } = await supabase.auth.getUser();

let isAdmin = false;

if (user) {
  const { data: admin } = await supabase
    .from('admins')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle();
isAdmin = !!admin;
}

// نستبعد من "أحدث المنتجات" أي منتج ظهر أصلًا في "المنتجات المميزة"، حتى لا
// يتكرر نفس المنتج في قسمين معًا (يظهر بوضوح عند وجود منتج واحد أو قليل).
const trilogyIds = new Set(trilogy.map((p) => p.id));
const featuredOnly = (featured || []).filter((p) => !trilogyIds.has(p.id));
const featuredIds = new Set(featuredOnly.map((f) => f.id));
const latestOnly = (products || []).filter((p) => !featuredIds.has(p.id) && !trilogyIds.has(p.id));

  return (
    <div className="py-6">
      <section className="rounded-2xl overflow-hidden border-2 border-brand-line">
        <img src="/hero.jpg" alt="CRAYON PLANET منتجات رقمية للأطفال" className="w-full h-auto" />
      </section>
      <div className="flex gap-3 flex-wrap mt-4">
        <Link href="/shop" className="btn btn-yellow">تصفّح المتجر</Link>
        <Link href="/shop" className="btn btn-ghost">التصنيفات</Link>
    {isAdmin && (
  <Link href="/admin" className="btn btn-ghost">
    ⚙️ إدارة المتجر
  </Link>
)}  </div>

      <section className="mt-10 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center font-bold">
        <div className="bg-brand-soft rounded-2xl p-4">📥<br />تحميل سهل</div>
        <div className="bg-brand-soft rounded-2xl p-4">🖨️<br />طباعة بسهولة</div>
        <div className="bg-brand-soft rounded-2xl p-4">🛡️<br />محتوى آمن</div>
        <div className="bg-brand-soft rounded-2xl p-4">💡<br />محتوى هادف</div>
      </section>

      {trilogy.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-1">⭐ تطبيقات الأبطال الثلاثة</h2>
          <p className="mb-3 text-sm opacity-80">جرّبي النسخة التجريبية المجانية داخل كل تطبيق أولاً، ثم افتحي النسخة الكاملة لطفلك.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {trilogy.map((p) => <ProductCard key={p.id} p={p} />)}
          </div>
        </section>
      )}

      {featuredOnly.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-3">المنتجات المميزة</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {featuredOnly.map((p) => <ProductCard key={p.id} p={p} />)}
          </div>
        </section>
      )}

      <section className="mt-10">
        <h2 className="mb-3">التصنيفات</h2>
        <div className="flex flex-wrap gap-2">
          {(categories || []).filter((c) => (products || []).some((p) => p.categories?.slug === c.slug)).map((c) => (
            <Link key={c.id} href={`/shop?cat=${c.slug}`} className="chip">{c.name}</Link>
          ))}
        </div>
      </section>

      {(products || []).some((p) => Number(p.price) === 0) && (
        <section className="mt-10">
          <h2 className="mb-1">🎁 الهدايا المجانية</h2>
          <p className="mb-3 text-sm opacity-80">جرّبي مجاناً أولاً، حمّلي مباشرة دون شراء.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {(products || []).filter((p) => Number(p.price) === 0).map((p) => <ProductCard key={p.id} p={p} />)}
          </div>
        </section>
      )}
      {(categories || []).map((c) => {
        const items = (products || []).filter((p) => p.categories?.slug === c.slug && !trilogyIds.has(p.id) && Number(p.price) > 0);
        if (!items.length) return null;
        return (
          <section key={c.id} className="mt-10">
            <div className="flex items-center justify-between mb-3">
              <h2>{c.name}</h2>
              <Link href={`/shop?cat=${c.slug}`} className="chip">عرض الكل ({items.length})</Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {items.slice(0, 8).map((p) => <ProductCard key={p.id} p={p} />)}
            </div>
          </section>
        );
      })}
      <div className="mb-10" />
      {!products?.length && (
        <section className="mt-10 mb-10">
          <Empty title="لا توجد منتجات بعد" sub="نجهّز منتجاتنا الآن. ستظهر هنا فور نشرها من لوحة الإدارة." />
        </section>
      )}
    </div>
  );
    }
        
