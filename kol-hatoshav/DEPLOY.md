# نشر קול התושב باستخدام Cloudflare — مرحلة تجريبية محمية

> **تنبيه مهم:** لا تفعّل استقبال البلاغات الحقيقية قبل توقيع اتفاق مع الجهة المحلية المعنية، ومراجعة قانونية وأمنية، وفحص آلية التوثيق والنسخ الاحتياطية والإتاحة. الواجهة المعروضة على GitHub Pages هي Demo ببيانات وهمية فقط.

## ما تم وما لم يتم

- الواجهة والتصميم بالعبرية والعربية والإنجليزية: جاهزة وقابلة للعرض.
- الكود الخلفي (Cloudflare Worker) وهجرة D1 والصلاحيات والاختبارات المحلية: جاهزة للتوصيل.
- حساب Cloudflare، D1 remote، Access، Turnstile، R2: **غير متصلة ولا يوجد نشر Backend**.
- `SERVICE_ENABLED` غير موجود عمدًا، لذا الخادم لا يستقبل بلاغات حتى لو نُشر.

## إعداد Cloudflare بحساب المالك

1. سجّل الدخول إلى حساب Cloudflare الذي تريد تشغيل المشروع فيه.
2. من Workers & Pages اربط GitHub repository الخاص بالمشروع؛ اختر **root directory** الذي يحتوي على `wrangler.toml` (`kol-hatoshav` داخل مستودع OZA-APEX-).
3. تأكد أن اسم Worker هو `kol-hatoshav` وأن Build/Deploy command هو `npx wrangler deploy`. لا تدخل أسرارًا ضمن GitHub ولا في ملفات الواجهة.
4. نفّذ `npm ci` بعد توليد `package-lock.json` محليًا، أو `npm install` عند أول إعداد. تأكد من إصدار Wrangler المطابق والتحديثات الأمنية قبل الإنتاج.
5. من بيئة محلية آمنة أو Cloudflare dashboard أنشئ قاعدة D1 باسم `kol-hatoshav-db`. بمثال CLI: `npx wrangler d1 create kol-hatoshav-db`، ثم استبدل `REPLACE_WITH_NEW_D1_DATABASE_ID` في `wrangler.toml` بالمعرف الذي صدر.
6. نفّذ الهجرة: `npx wrangler d1 migrations apply kol-hatoshav-db --remote`.
7. اضبط Cloudflare Zero Trust Access لحماية `/api/staff/*` و`/api/admin/*`، بما فيه جميع الصفحات/النقاط الإدارية، باستخدام تسجيل دخول الموظفين (MFA بحسب السياسة). اضبط `ACCESS_TEAM_DOMAIN` و`ACCESS_AUD` الخاصة بتطبيق Access نفسه؛ الـ Worker يتحقق من التوقيع/issuer/audience ثم يقرأ الدور من جدول `staff_members`.
8. أنشئ موقع Turnstile للمجال/الدومين واضبط `TURNSTILE_SITE_KEY` كمتغير عام و`TURNSTILE_SECRET` عبر `wrangler secret put` أو شاشة أسرار Cloudflare، **لا تسجّل السر في GitHub**.
9. عيّن مسؤولًا واحدًا فقط في جدول `staff_members` بدور `superadmin` وبالبريد الذي تم التحقق منه في Access. لا تنسخ أي مثال بريد من الاختبارات. تحقق من الصلاحيات في بيئة خاصة قبل الوصول العام.
10. اختياري: أنشئ R2 bucket خاصًا للصور واربطه `PHOTOS` (بدون إتاحة عامة). لا تفعّله حتى تُستكمل سياسة الصور والحذف والاحتفاظ.
11. اختبر على نطاق محدود / بيانات مصطنعة: التحقق عبر Access؛ منع قراءة بيانات مجلس آخر؛ منع زائر من فتح لوحة موظف؛ Turnstile؛ إنشاء بلاغ وهمي؛ متابعة بمفتاح خاص؛ سجلات الحالة؛ استعادة النسخ الاحتياطية؛ الوصول عبر الهاتف وقارئات الشاشة.
12. لا تضف `SERVICE_ENABLED = "true"` إلا **بعد** موافقة رسمية وفحص أمان فعلي وتوثيق سياسة الخصوصية والمعالجة والاحتفاظ. في غير ذلك سيعيد API 503 ويحفظ سلامة المستخدمين.

## توجيه الموقع

- GitHub Pages: نسخة مستقلة للعرض فقط؛ لا API حقيقي ولا مشاركة بلاغات بين الأجهزة.
- Cloudflare Worker + Assets + D1: يقدّم `site/` مع `/api/*` من Worker على نفس الأصل، ويمكنه حفظ البلاغات عبر الأجهزة بعد الإعداد والتفعيل الصحيحين.
- إن كان للمجلس اشتراط استضافة داخل إسرائيل أو اتفاقات محددة لمعالجة البيانات، تحقّق من أهلية الاستضافة قبل اختيار Cloudflare.

## ملاحظات الأمان

- **لا تطلب أسماء أو هويات المواطنين**؛ الانتباه لأن الموقع والصورة والوصف قد يحددون الشخص بشكل غير مباشر.
- إبقاء البلاغات التجريبية والتطبيق المحلي بعيدًا عن البيانات الشخصية الفعلية.
- حسابات Demo محلية وغير محمية، ولا يجوز استخدامها كمستخدمين حقيقيين.
- لا يمكن ضمان أن الاستضافة ستبقى 0₪ مع تجاوز حدود الخطط المجانية أو المتطلبات المهنية.

مصادر رسمية:
- https://developers.cloudflare.com/d1/get-started/
- https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/
- https://developers.cloudflare.com/cloudflare-one/identity/
- https://developers.cloudflare.com/turnstile/get-started/