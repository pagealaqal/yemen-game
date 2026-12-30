# SANAA-003 — ربط تجريبي للشخصية المهيكلة (فرع `sanaa-003-player-rig-trial-opencode`)

> **فرع الأداء المعزول (`sanaa-003-trial-perf-opencode`):** هذه نسخة اختبارية منفصلة غرضها
> تجربة **التحميل الكسول** لشخصيات NPC (وحدة `sanaa-npc-cast-lazy.js` من مراجعة Instinct،
> مع تعديل اندماج واحد لمزامنة طور الحركة عند تبديل LOD). الحزمة المعتمدة للتجربة على فرع
> `sanaa-003-player-rig-trial-opencode` عند `cd121f1` لم تُلمس. الافتراضي في هذه النسخة هو
> الوحدة الكسولة، و`?npclazy=0` يعيد وحدة `sanaa-npc-cast.js` المرجعية للمقارنة من نفس الالتزام.
> التفاصيل والأرقام في `REPORT-perf.md` و`evidence-perf/perf_metrics.json`.

صفحة عرض وتحكم تجريبية واحدة للشخصية المعتمدة. الأصل الحالي في هذه التجربة هو
`assets/sanaa-003-player-rigged-v8.glb`
(SHA-256 `980e7ee0cc3011fee65c6c32849ec5f31f6133425d56489f067236bb07e6f7a1`، 9,965,840 بايت):
هندسة/جلد/خامات/صور الأصل المعتمد v2/v6 كما هي، مع **26 مقطعًا** بأسماء المالك الحرفية
(`Idle, Walk, Run, Sprint, Jump, Fall, Land, Crouch, Climb, Turn, Jump Start, Jump Loop,
Jump Land, Hard Landing, Running Jump, Long Jump, Vault Low, Vault High, Climb Up, Climb Down,
Mantle, Drop Down, Roll Landing, Get Up, Ladder Climbing, Obstacle Traversal`) —
**كلها الـ26 مؤلَّفة إجرائيًا لهذه الشخصية** (`authored8.py` + `clips.py`): Idle 2.0ث،
Walk 1.0ث، Run 0.7ث، Jump 0.8ث مع Jump Start/Loop/Land على وضعية قمة القفزة،
Roll Landing 0.95ث (تدحرج 360°) + Get Up، وباقي المقاطع 21 على نفس الهيكل (20 مفصلًا).
لا يوجد أي مقطع منقول من `base-character`. صفحة التجربة تستعمل حالات `idle/walk/run/jump`
بالحروف الصغيرة، فتوجد خريطة أسماء في `sanaa-asset-config.js` فقط (`clipAliases`) —
`SANAA-003/dev/js` لم يُلمس. التفاصيل في `REPORT.md` §10.

كل شيء في هذا المجلد مضافة تجريبية فقط: لا تعديل على الـGLB المعتمد، ولا على
`SANAA-003/dev/js/` القائمة، ولا على `three.module.js`، ولا على `main` أو
GitHub Pages. المتحكم وواصفه ومحوّل الجسر تُحمَّل كما هي من `../dev/js/`.

## الملفات

| الملف | الدور |
| --- | --- |
| `index.html` | صفحة التجربة (WebGL2، importmap محلي إلى `../../three.module.js`، أزرار لمس + HUD) |
| `sanaa-asset-config.js` | ثوابت الأصل: المسار، البصمة، `scale = 896/511`، `yOffset = +0.875`، `yawOffset = +90°`، أسماء المقاطع ومددها وأزمنة الدمج، وقائمة `npcCast` (عشر شخصيات LOD0 ومواقعها) |
| `sanaa-player-visual.js` | طبقة العرض بين المتحكم والـGLB: `AnimationMixer` + `crossFade` حسب `stepResult.animation`، `jump` بـ`LoopOnce`+`clampWhenFinished`، حارس ضد root motion، ودوال قياس (حدود/ملامسة القدم) |
| `sanaa-trial-app.js` | المشهد والكاميرا المتتبعة والمدخلات والـHUD وحلقة العرض + واجهة `window.__trial` للاختبار الآلي (وفيه حماية الخامات: خريطة بيئة + قصر metalness) |
| `sanaa-npc-cast.js` | عشر شخصيات NPC بثلاث درجات لكل واحدة (ملفات pass 3 في `assets/npc/`): تحميل، وضعيات، حلقات `walk`، تبديل LOD بالمسافة (8م/25م)، إظهار/إخفاء |
| `sanaa-npc-cast-lazy.js` | **نسخة فرع الأداء:** الوحدة نفسها بواجهة `createNpcCast` مع تحميل كسول (تحميل درجة كل NPC عند البدء فقط + mixer واحد لكل NPC)؛ أصلها من Instinct (sha `be9c9819…`) + تعديل اندماج واحد لمزامنة طور الحركة عند التبديل |
| `perf-probe.js` | **نسخة فرع الأداء:** أداة قياس Instinct (تُحمّل عند `?perf=1` فقط) — تطبع سطر `PERF {...}` و`window.__perf.get()`: زمن الجهوزية، طلبات NPC وحجمها، عدّادات العرض، كلفة خطوة المحاكاة، وfps خامل |
| `loaders/GLTFLoader.js` | نسخة حرفية من `examples/jsm/loaders/GLTFLoader.js` في Three r160 |
| `utils/BufferGeometryUtils.js` | نسخة حرفية من `examples/jsm/utils/BufferGeometryUtils.js` في Three r160 |
| `tests/trial-verify.py` | الاختبار الآلي الفعلي (Headless Chrome عبر Playwright) وتوليد الأدلة و`evidence/metrics.json` |
| `tests/trial-perf-verify.py` | **اختبار فرع الأداء:** يقارن الوحدة الكسولة (افتراضي) مع المرجعية (`?npclazy=0`) من نفس الالتزام: الملفات المنزّلة عند البدء، الذاكرة، تبديل LOD2 عند الابتعاد، واتصال طور الحركة عند التبديل → `evidence-perf/perf_metrics.json` |
| `evidence/` | GIFات الحركات الأربع، شرائح اللقطات، لقطات الأوضاع القصوى، إطارات متتابعة، `metrics.json`، لقطة شاشة الهاتف |
| `evidence-perf/` | **أدلة فرع الأداء:** `perf_metrics.json`، `trial-verify-metrics.json` (الاختبار الكامل على الوحدة الكسولة)، `lazy_lod_ranges.json` ولقطات تحت 8م/8–25م/فوق 25م، `lod_crossing_pairs.json` + لوحة أزواج العبور 8م/25م، `first_frame_lazy_2560x1440.png`/`first_frame_eager_2560x1440.png`، `perf-probe-lazy-sample.json` |
| `REPORT.md` | تقرير التسليم الكامل |
| `SHA256SUMS.txt` | بصمات كل ملفات هذا المجلد |

## التشغيل

الصفحة وحدات ES تستورد `three.module.js` والـGLB بمسارات نسبية، لذا تحتاج خادم ملفات
محليًا (فتح `index.html` مباشرة بـ`file://` لا يعمل).

من جذر المستودع:

```bash
python3 -m http.server 8000
```

- على الحاسوب: `http://127.0.0.1:8000/SANAA-003/trial/`
- على S23 Ultra (نفس شبكة Wi‑Fi): `python3 -m http.server 8000 --bind 0.0.0.0` ثم افتح
  `http://<عنوان-IP-للحاسوب>:8000/SANAA-003/trial/` في Chrome على الهاتف.

> لا يوجد رابط عام لهذه الصفحة: لم يُنشر شيء على GitHub Pages ولا أي استضافة عامة.
> إن أراد المالك رابطًا عامًا (أو نشره على Pages) فذلك قراره وحده وينفَّذ في خطوة منفصلة.

## التحكم

- **لمس**: أزرار D‑pad (أمام ▲ / خلف ▼ / يسار ◀ / يمين ▶) أسفل اليمين، وزر **جري** (تبديل
  باللمس: اضغط مرة لتشغيل وضع الجري ثم مرة لإطفائه)، وزر **قفز**.
- **لوحة مفاتيح**: `WASD` أو الأسهم للحركة، `Shift` للجري (استمرار بالضغط)، `Space` للقفز.
- اتجاهات المدخلات ثابتة في العالم (أمام = ‎−Z عند البداية)؛ الكاميرا تتبع خلف الشخصية.
- القفز يعمل من الأرض فقط بفيزياء المتحكم الافتراضية (سرعة إقلاع 8.5، جاذبية 24).

## معاملات URL

- `?sim=1` — إيقاف حلقة `requestAnimationFrame` (للاختبار الآلي: الخطوات عبر `window.__trial.step(dt)`).
- `?dpr=1.5` — حدّ `devicePixelRatio` (الافتراضي `min(dpr, 2)`).
- `?npclazy=0` — (فرع الأداء فقط) استخدام وحدة NPC المرجعية `sanaa-npc-cast.js` بدل الكسولة.
- `?perf=1` — (فرع الأداء فقط) تحميل `perf-probe.js` بعد التطبيق وطبع سطر `PERF {...}` في الكونسول (لا يُحمَّل افتراضيًا حتى يبقى اختبار `?sim=1` نظيفًا).

## الاختبار الآلي

```bash
python3 SANAA-003/trial/tests/trial-verify.py           # كامل مع الأدلة (~50 ثانية)
python3 SANAA-003/trial/tests/trial-verify.py --skip-evidence
python3 SANAA-003/trial/tests/trial-perf-verify.py      # فرع الأداء: الكسول مقابل المرجعي (~20 ثانية)
```

يتطلب: Python 3 + `playwright` (Python) + `Pillow` + Google Chrome على `/usr/bin/google-chrome`.
التقرير النهائي والنتائج المقيسة في `REPORT.md` و`evidence/metrics.json`.
