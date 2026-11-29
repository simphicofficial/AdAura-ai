from pathlib import Path
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import ImageReader

ROOT=Path(__file__).resolve().parent.parent
pdfmetrics.registerFont(TTFont('UI',str(ROOT/'assets/Inter-Regular.ttf')))
pdfmetrics.registerFont(TTFont('UIBold',str(ROOT/'assets/Inter-SemiBold.ttf')))
OUT=ROOT/'Adaura-Premium-Screens.pdf'
screens=[
('01-authentication','Authentication','FR-001-005'),
('02-onboarding','Welcome & onboarding','FR-016, 031'),
('03-brand-profile','Business & brand profile','FR-017-023'),
('04-overview','Campaign desk','FR-085, 087-091, 120-123'),
('05-campaign-brief','Guided campaign brief','FR-024-031, 041'),
('06-plan-approval','Expanded plan approval','FR-026-030, 118'),
('06a-fashion-model','Fashion model: upload or generate','FR-043 + clarified model flow'),
('06b-product-fitting','Product-to-model fitting','FR-041-043 + clarified fitting flow'),
('07-creative-studio','Visual & copy studio','FR-041-062'),
('08-content-review','Content review & pre-check','FR-040, 063-074'),
('09-publishing','Preview, scheduling & publishing','FR-075-086'),
('10-accounts-team','Advertising accounts & team','FR-004-015'),
('11-occasion-calendar','Occasion calendar','FR-033-040'),
('12-performance','Performance & optimization','FR-092-114'),
('13-billing','Subscription & billing','FR-124-136'),
('14-publishing-recovery','Supplement / Partial publishing failure','FR-079-081'),
('15-billing-read-only','Supplement / Failed renewal, read-only state','FR-135-136'),
('16-model-upload','Supplement / Own-model upload','User-clarified model flow'),
('17-fitting-inputs','Supplement / Product-fitting input state','FR-041-043 + clarified fitting flow'),
('18-sidebar-collapsed','Supplement / Collapsed navigation','Interface polish / navigation')]
c=canvas.Canvas(str(OUT),pagesize=(1200,900),pageCompression=1)
c.setTitle('Adaura | Premium screen redesign')
c.setAuthor('Adaura FYP Design Collection')
c.setSubject('Fifteen scope-aligned screens and five supporting states')

# A readable index is also a PDF navigation surface.
c.setFillColor(HexColor('#282331'));c.rect(0,0,1200,900,fill=1,stroke=0)
c.setFillColor(HexColor('#dec9f5'));c.setFont('UI',13);c.drawString(680,824,'INTERFACE & WORKFLOW')
with Image.open(ROOT/'assets/adaura-logo-light.png') as brand: brand_ratio=brand.height/brand.width
c.drawImage(str(ROOT/'assets/adaura-logo-light.png'),64,790,width=180,height=180*brand_ratio,mask='auto')
c.setFillColor(HexColor('#ffffff'));c.setFont('UIBold',43);c.drawString(64,749,'Campaign Desk')
c.drawString(64,693,'& Creative Studio')
c.setFont('UI',15);c.setFillColor(HexColor('#d2cadb'))
c.drawString(64,650,'15 design screens. 5 supporting states. One requirements-led workflow.')
c.drawString(64,622,'Local FYP design prototype | 25 November 2026')
for i,(slug,title,fr) in enumerate(screens):
 col=i//10;row=i%10;x=64+col*560;y=548-row*39
 c.setFillColor(HexColor('#decbef'));c.setFont('UI',11);c.drawString(x,y,f'{i+1:02d}')
 c.setFillColor(HexColor('#ffffff'));c.setFont('UI',13);c.drawString(x+35,y,title)
 c.linkRect('',slug,(x,y-8,x+520,y+20),relative=0,thickness=0)
c.setFillColor(HexColor('#cac0d4'));c.setFont('UI',11)
c.drawString(64,95,'Meta image advertising | Human approval gates | South Asian fashion context | Paddle test mode')
c.drawString(64,72,'Editable HTML/CSS/JS and detailed requirements mapping are included in the accompanying folder.')
c.drawString(64,49,'All performance numbers, plan prices, imagery, platform operations and payments are illustrative.')
c.showPage()

for i,(slug,title,fr) in enumerate(screens):
 image_path=ROOT/'screens'/f'{slug}.png'
 with Image.open(image_path) as image:iw,ih=image.size
 w=1200;inset=26;image_w=w-inset*2;image_h=image_w*ih/iw;h=image_h+124
 c.setPageSize((w,h));c.bookmarkPage(slug);c.addOutlineEntry(title,slug,level=0)
 c.setFillColor(HexColor('#f8f7f6'));c.rect(0,0,w,h,fill=1,stroke=0)
 c.setFillColor(HexColor('#654782'));c.setFont('UI',10);c.drawString(inset,h-28,f'ADAURA / {i+1:02d}')
 c.setFillColor(HexColor('#282331'));c.setFont('UIBold',19);c.drawString(inset,h-54,title)
 c.setFillColor(HexColor('#63586b'));c.setFont('UI',9);c.drawRightString(w-inset,h-28,fr)
 c.drawRightString(w-inset,h-50,'SUPPORTING STATE' if i>=15 else 'NEW WORKFLOW SCREEN' if slug.startswith(('06a','06b')) else 'REDESIGNED SOURCE SCREEN')
 c.drawImage(ImageReader(str(image_path)),inset,46,width=image_w,height=image_h)
 c.setFillColor(HexColor('#63586b'));c.setFont('UI',8)
 c.drawString(inset,24,'Design prototype - illustrative data. No live services are connected.')
 c.drawRightString(w-inset,24,f'{i+2:02d} / {len(screens)+1}')
 c.showPage()
c.save()
print(f'Created {OUT} ({OUT.stat().st_size:,} bytes), {len(screens)+1} pages')
