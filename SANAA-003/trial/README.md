# SANAA-003 — ربط تجريبي للشخصية المهيكلة (فرع `sanaa-003-player-rig-trial-opencode`)

صفحة عرض وتحكم تجريبية واحدة للشخصية المعتمدة
`SANAA-003/player-rig-opencode/sanaa-003-player-rigged-v2.glb`
(SHA-256 `7a0bcdd486c4bbfff886ba3be950992f4540ffa94ded7ae43702b3e65b6244b8`، 9,281,880 بايت).

كل شيء في هذا المجلد مضافة تجريبية فقط: لا تعديل على الـGLB المعتمد، ولا على
`SANAA-003/dev/js/` القائمة، ولا على `three.module.js`، ولا على `main` أو
GitHub Pages. المتحكم وواصفه ومحوّل الجسر تُحمَّل كما هي من `../dev/js/`.

## الملفات

| الملف | الدور |
| --- | --- |
| `index.html` | صفحة التجربة (WebGL2، importmap محلي إلى `../../three.module.js`، أزرار لمس + HUD) |
| `sanaa-asset-config.js` | ثوابت الأصل: المسار، البصمة، `scale = 896/511`، `yOffset = +0.875`، `yawOffset = +90°`، أسماء المقاطع ومددها وأزمنة الدمج |
| `sanaa-player-visual.js` | طبقة العرض بين المتحكم والـGLB: `AnimationMixer` + `crossFade` حسب `stepResult.animation`، `jump` بـ`LoopOnce`+`clampWhenFinished`، حارس ضد root motion، ودوال قياس (حدود/ملامسة القدم) |
| `sanaa-trial-app.js` | المشهد والكاميرا المتتبعة والمدخلات والـHUD وحلقة العرض + واجهة `window.__trial` للاختبار الآلي |
| `loaders/GLTFLoader.js` | نسخة حرفية من `examples/jsm/loaders/GLTFLoader.js` في Three r160 |
| `utils/BufferGeometryUtils.js` | نسخة حرفية من `examples/jsm/utils/BufferGeometryUtils.js` في Three r160 |
| `tests/trial-verify.py` | الاختبار الآلي الفعلي (Headless Chrome عبر Playwright) وتوليد الأدلة و`evidence/metrics.json` |
| `evidence/` | GIFات الحركات الأربع، شرائح اللقطات، لقطات الأوضاع القصوى، إطارات متتابعة، `metrics.json`، لقطة شاشة الهاتف |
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

## الاختبار الآلي

```bash
python3 SANAA-003/trial/tests/trial-verify.py           # كامل مع الأدلة (~50 ثانية)
python3 SANAA-003/trial/tests/trial-verify.py --skip-evidence
```

يتطلب: Python 3 + `playwright` (Python) + `Pillow` + Google Chrome على `/usr/bin/google-chrome`.
التقرير النهائي والنتائج المقيسة في `REPORT.md` و`evidence/metrics.json`.
