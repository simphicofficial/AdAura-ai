from pathlib import Path
import json
import pypdfium2 as pdfium
from pypdf import PdfReader
from PIL import Image, ImageDraw

root=Path(__file__).resolve().parent.parent
pdf=root/'Adaura-Premium-Screens.pdf'
doc=pdfium.PdfDocument(str(pdf));reader=PdfReader(pdf)
assert len(doc)==len(reader.pages)==21
assert len(reader.outline)==20
out=root/'tools'/'qa';out.mkdir(exist_ok=True)
thumbs=[]
for i in range(len(doc)):
 page=doc[i];w,h=page.get_size()
 image=page.render(scale=500/w).to_pil().convert('RGB')
 assert image.getextrema() != ((255,255),(255,255),(255,255))
 tile=Image.new('RGB',(520,620),'#e7ebe2')
 image.thumbnail((500,580))
 tile.paste(image,((520-image.width)//2,10))
 ImageDraw.Draw(tile).text((15,600),f'PDF page {i+1:02d}',fill='#20372b')
 thumbs.append(tile)
 if i in [0,7,8,18,19,20]:
  page.render(scale=1000/w).to_pil().save(out/f'pdf-page-{i+1:02d}.png')
sheet=Image.new('RGB',(2080,((len(doc)+3)//4)*620),'#e7ebe2')
for i,tile in enumerate(thumbs):sheet.paste(tile,((i%4)*520,(i//4)*620))
sheet.save(out/'pdf-contact-sheet.png')
summary={'pages':len(doc),'bookmarks':len(reader.outline),'cover_links':len(reader.pages[0].get('/Annots',[])),'file_bytes':pdf.stat().st_size,'rendered_pages':len(doc),'renderer':'pypdfium2','status':'pass'}
(root/'docs'/'pdf-qa.json').write_text(json.dumps(summary,indent=2),encoding='utf8')
print(json.dumps(summary))
