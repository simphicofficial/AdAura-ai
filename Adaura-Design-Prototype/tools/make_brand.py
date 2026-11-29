"""Build portable, outlined AdAura SVG artwork from the locally licensed Inter font."""
from pathlib import Path
import struct
from reportlab.pdfbase.ttfonts import TTFont

ROOT=Path(__file__).resolve().parent.parent
FONT=ROOT/'assets/Inter-SemiBold.ttf'
data=FONT.read_bytes()
u16=lambda p:struct.unpack_from('>H',data,p)[0]
i16=lambda p:struct.unpack_from('>h',data,p)[0]
u32=lambda p:struct.unpack_from('>I',data,p)[0]
tables={data[12+i*16:16+i*16].decode():u32(20+i*16) for i in range(u16(4))}
face=TTFont('AdAuraArtwork',str(FONT)).face
units=u16(tables['head']+18)
long_loca=i16(tables['head']+50)
def glyph_path(glyph):
    loc=tables['loca'];p=tables['glyf']+(u32(loc+glyph*4) if long_loca else u16(loc+glyph*2)*2)
    contours=i16(p)
    if contours<0:raise ValueError('Wordmark needs a simple outline glyph')
    ends=[u16(p+10+i*2) for i in range(contours)]
    pos=p+10+contours*2;pos+=2+u16(pos)
    flags=[]
    while len(flags)<ends[-1]+1:
        flag=data[pos];pos+=1;flags.append(flag)
        if flag&8:
            repeats=data[pos];pos+=1;flags.extend([flag]*repeats)
    coords=[]
    for short,same in [(2,16),(4,32)]:
        values=[];current=0
        for flag in flags:
            if flag&short:
                delta=data[pos];pos+=1
                if not flag&same:delta=-delta
            elif flag&same:delta=0
            else:delta=i16(pos);pos+=2
            current+=delta;values.append(current)
        coords.append(values)
    points=[(x,y,bool(f&1)) for x,y,f in zip(*coords,flags)]
    parts=[];start=0
    for end in ends:
        contour=points[start:end+1];start=end+1
        first,last=contour[0],contour[-1]
        if first[2]:origin=first;sequence=contour[1:]
        elif last[2]:origin=last;sequence=contour[:-1]
        else:origin=((first[0]+last[0])/2,(first[1]+last[1])/2,True);sequence=contour
        parts.append(f'M{origin[0]:g} {origin[1]:g}')
        pending=None
        for point in sequence+[origin]:
            if point[2]:
                if pending:parts.append(f'Q{pending[0]:g} {pending[1]:g} {point[0]:g} {point[1]:g}');pending=None
                else:parts.append(f'L{point[0]:g} {point[1]:g}')
            else:
                if pending:parts.append(f'Q{pending[0]:g} {pending[1]:g} {(pending[0]+point[0])/2:g} {(pending[1]+point[1])/2:g}')
                pending=point
        parts.append('Z')
    return ''.join(parts)

def symbol(primary,accent):
    return f'''<path fill="{primary}" d="M10 53 26.8 14.5C29.1 9.1 35.8 9.1 38.1 14.5L55 53H44.4L32.5 24.2 20.6 53Z"/><path fill="{accent}" d="M17 38.9C27.8 33.9 38 34.5 48 40L51.7 48.6C37.8 40.7 27.8 40.3 13.2 47.6Z"/><path d="M40.8 5.5C51.7 9 59 19.2 59 30.5" fill="none" stroke="{accent}" stroke-width="2.2" stroke-linecap="round"/>'''

word=[];cursor=0
for char in 'AdAura':
    glyph=face.charToGlyph[ord(char)]
    word.append(f'<path transform="translate({cursor:g} 0)" d="{glyph_path(glyph)}"/>')
    cursor+=face.charWidths[ord(char)]*units/1000-42
scale=43/units
width=82+cursor*scale+5
for variant,primary,accent,ink in [('dark','#176b50','#b79a61','#172d25'),('light','#ffffff','#d6c18e','#ffffff'),('mono','#176b50','#176b50','#176b50')]:
    content=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:g} 72" role="img" aria-label="AdAura"><title>AdAura</title><g transform="translate(0 3)">{symbol(primary,accent)}</g><g fill="{ink}" transform="translate(79 53) scale({scale:g} {-scale:g})">{"".join(word)}</g></svg>'
    (ROOT/'assets'/f'adaura-logo-{variant}.svg').write_text(content,encoding='utf8')
    (ROOT/'assets'/f'adaura-mark-{variant}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>AdAura</title>{symbol(primary,accent)}</svg>',encoding='utf8')
print('Created six outlined SVG brand assets; no font dependency.')
