# SANAA-006 — حزمة الشخصيات اليمانية (Yemeni character roster)

8 شخصيات GLB منسّكة بأزياء يمانية وحركات (Idle/Walk/Run/Sit/Wave) ووجوه واضحة —
توليد إجرائي بالكامل (مجاني، بلا أصول أو خدمات مدفوعة)، بهدف استخدامها كروستر NPC
جانب اللاعب المعتمد v8 والشخصيات العشر الحالية.

- **التقرير الفني الكامل:** [`REPORT.md`](REPORT.md) (جدول الملفات، البنية، الحركات، الفروق، دليل الاختبار، الحدود).
- **الشخصيات:** `characters/*.glb` + `characters/manifest.json` (الأحجام/البصمات/المقاطع).
- **المعاينات:** `previews/` (روستر أمامي و3/4، وجوه قريبة، شبكة الحركات 8×5، بطاقة لكل شخصية).
- **العرض التفاعلي:** `viewer/preview.html` (three.js r160 محلي + GLTFLoader؛ يحتاج HTTP وليس file://).
- **الأدوات:** `tools/` (بناء GLB من الصفر: `build_characters.py`، عارض الصور `render_previews.py`، مولّد المعاينات `make_previews.py`).
- **الاختبارات:** `tests/verify-glb.mjs` (Node، 376 فحصًا) و`tests/verify-characters.py` (three.js بلا واجهة، 54 فحصًا).
- **الأدلة:** `evidence/` (نتائج JSON + لقطات التحقق).

## تشغيل سريع

```bash
# من جذر المستودع
node SANAA-006/tests/verify-glb.mjs                  # فحص هيكلي وحركي (Node فقط)
python3 SANAA-006/tests/verify-characters.py         # تحميل three.js + تشغيل الـ40 حركة + لقطة
python3 SANAA-006/tools/build_characters.py          # إعادة توليد الشخصيات الثمانية
python3 SANAA-006/tools/make_previews.py             # إعادة توليد المعاينات

# عرض تفاعلي
cd SANAA-006 && python3 -m http.server 8000
# http://127.0.0.1:8000/viewer/preview.html?mode=roster&files=../characters/01-young-man-brown-blazer.glb,../characters/02-young-man-navy-blazer.glb
```

## اصطلاح الأصل

المتر، `+Y` أعلى، **`+Z` أمام الشخصية**، باطن القدمين على `y = 0`، 24 عظمة بأسماء
`root, hips, spine, chest, neck, head, jaw, clavicleL/R, upperarmL/R, forearmL/R, handL/R, thighL/R, shinL/R, footL/R, toeL/R, propR`،
شبكة واحدة بمادة واحدة وألوان رؤوس (`COLOR_0`)، ومقاطع `Idle` (2.0 ث)، `Walk` (1.0 ث)، `Run` (0.7 ث)، `Sit` (2.0 ث)، `Wave` (2.0 ث، غير حلقي).

## الترخيص

كل الهندسة والحركات مُولَّدة داخل هذا المستودع بشيفرة `tools/` (Python + numpy)؛
لا تحتوي الملفات على أصول من جهات خارجية. `viewer/three.module.js` و`viewer/loaders/GLTFLoader.js`
و`viewer/utils/BufferGeometryUtils.js` مأخوذة من three.js r160 (رخصة MIT) من جذر المستودع نفسه.
