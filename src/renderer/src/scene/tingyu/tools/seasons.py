"""Pack four optional, mutually exclusive seasonal textures."""
from pathlib import Path
from PIL import Image, ImageDraw
import numpy as np
home=Path(__file__).resolve().parents[1]
im=Image.open(home/'source/seasons.png').convert('RGBA')
for i,name in enumerate(['spring','summer','autumn','winter']):
    y,z=[0,314,627,941,1254][i:i+2]
    # Three fitted openings occupy one transparent row of the sheet.
    scene=im.crop((0,y+2,625,z-2)).resize((512,256),0)
    sheet=Image.new('RGBA',(1024,256))
    for offset,width,height in [(0,407,223),(216,413,255),(580,191,151)]:
        section=scene.resize((width,height),0)
        alpha=Image.new('L',section.size)
        draw=ImageDraw.Draw(alpha)
        if offset==0:
            draw.ellipse((97,3,301,223),255)
            bounds=(96,2,302,223)
        elif offset==216:
            for j in range(6):
                a,b=32+j*59,11+j*16
                draw.polygon([(a,b),(a+48,b+13),(a+48,b+124),(a,b+111)],255)
            bounds=(31,10,377,216)
        else:
            draw.polygon([(18,37),(158,3),(158,121),(92,110),(18,133)],255)
            bounds=(17,2,159,134)
        section.putalpha(alpha)
        sheet.paste(section.crop(bounds),(offset,0))
    for n,(l,r) in enumerate([(630,990),(991,1254)]):
        bits=np.asarray(im.crop((l,y,r,z))).astype('int16')
        R,G,B,_=bits.transpose(2,0,1)
        bits[(R-G>48)&(B-G>54)]=0
        tile=Image.fromarray(bits.astype('uint8'))
        tile=tile.crop(tile.getbbox())
        sheet.paste(tile.resize((148,256),0),(728+n*148,0))
    sheet.save(home/f'art/{name}.webp',quality=93,method=6)
    print(name,sheet.size)
