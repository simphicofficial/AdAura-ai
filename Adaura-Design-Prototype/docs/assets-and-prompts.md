# Asset ledger

Both images were generated with the built-in image-generation tool for this project, copied into the workspace, and visually inspected. They are illustrative sample campaign content.

## Editorial image

Saved project asset: `assets/emerald-editorial.png`.

Final prompt:

> Use case: photorealistic-natural. Asset type: editorial fashion photograph for an illustrative advertising-platform design prototype. Create one refined high-end fashion editorial photograph, portrait 4:5 composition. An adult Pakistani woman in an exquisite deep emerald green embroidered chiffon three-piece shalwar kameez and sheer matching dupatta, photographed full length in a warm ivory sandstone courtyard with a simple arch. Natural South Asian features, elegant restrained styling, realistic intricate garment embroidery and fabric drape. Warm diffuse daylight, muted warm stone, deep pine green and antique gold accents. Quiet luxury boutique campaign, premium art direction, rich realistic fabric texture, subtle film grain. Model centered with breathing room above and at sides for flexible crop. No text, no watermark, no logo, no collage. This is illustrative sample campaign content, not a real client's product.

## Studio image

Saved project asset: `assets/emerald-studio.png`.

Final prompt:

> Use case: photorealistic-natural. Asset type: illustrative fashion-campaign variant for an advertising platform UI prototype. Portrait 4:5 premium fashion editorial, adult Pakistani female model wearing deep emerald green traditional embroidered chiffon shalwar kameez with delicate antique gold embroidery and matching sheer dupatta. Full length, calm straight-on pose, clean warm beige studio backdrop, subtle textured plaster floor, diffuse professional softbox lighting, luxury Pakistani boutique aesthetic. Beautiful realistic garment details, refined understated composition with breathing space. No writing, logos, watermarks or collage. This is an illustrative creative variant, not an actual client's garment.

## Local typography and graphics

- `assets/interface.ttf` and `assets/interface-semibold.ttf` are copies of the user's installed Windows Segoe UI fonts for stable local rendering. They remain subject to Microsoft's font license; replace with an appropriately licensed font before distributing or publishing the prototype source.
- Georgia uses the installed system font.
- Logo mark, UI icons and chart paths are editable SVG defined in `app.js`. They are project-authored assets. The logo is a proposed visual refinement, not a claim of trademark registration.
- The third studio image is a CSS detail crop of the editorial image, explicitly labeled “Crop study”.
- No remote asset URLs or external font/CDN dependencies are needed to view the delivered design.


## Current UI font (enterprise revision)

- `assets/InterVariable.woff2`: downloaded from the official Inter distribution, https://rsms.me/inter/font-files/InterVariable.woff2 . Used locally by every application screen.
- `assets/Inter-LICENSE.txt`: SIL Open Font License 1.1 from https://raw.githubusercontent.com/rsms/inter/master/LICENSE.txt .
- `assets/Inter-Regular.ttf` and `assets/Inter-SemiBold.ttf`: static 400/600 instances at optical size 14 derived from the official variable font for PDF embedding.
- The earlier Segoe UI assets and notes above are historical; the active enterprise interface and PDF now use Inter. The original font files are not needed by the active theme.

## Model and fitting revision assets

- `assets/model-neutral-studio.png`: neutral-clothing base model, created with the built-in image-generation tool from the existing studio model reference.
- `assets/emerald-product-flatlay.png`: separate garment reference, created with the built-in image-generation tool from the existing emerald outfit.
- Exact final prompts, input roles and prototype boundaries: [model-flow-image-prompts.md](model-flow-image-prompts.md).
- Both project-bound PNGs are saved inside this prototype. The fitting screen uses the original `assets/emerald-studio.png` as a clearly labeled pre-made sample result.


## Navigation and avatar update

Navigation glyphs are project-authored filled SVG geometry defined in `interface.js`, separate from outline action icons. User photos are locally bundled in `assets/avatars/` and shared by a single identity mapping. The workspace and ad-preview brand avatars use the existing fashion image. See `../assets/avatars/README.md` for portrait source URLs and fictional prototype-identity mappings. No external requests are needed when viewing the prototype.
