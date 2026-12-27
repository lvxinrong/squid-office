"""Offline packing only. Masters stay untouched. Run with the Character Lab venv."""
import json
from pathlib import Path
from PIL import Image, ImageDraw
import numpy as np

home=Path(__file__).resolve().parents[1]
art=home/'art'
v1=home.parent/'v1'/'art'
def source(name):
    return Image.open(home/'source'/(name+'.png')).convert('RGBA')
def cut(img,points):
    mask=Image.new('L',img.size)
    ImageDraw.Draw(mask).polygon(points,255)
    img.putalpha(mask)
    return img
def key(im):
    a=np.asarray(im).astype('int16')
    r,g,b,_=a.transpose(2,0,1)
    a[(r-g>68)&(b-g>65)&(r+b>205)]=0
    a[(b-g>40)&(r-g>37)&(g<75)]=0
    return Image.fromarray(a.astype('uint8'))
room=source('room')
floor=cut(room.copy(),[(0,445),(580,270),(580,217),(618,198),(624,194),(704,210),(754,251),(900,218),(1669,444),(1670,941),(0,941)])
wall=room.copy()
wall.putalpha(floor.getchannel('A').point(lambda a:255-a))
assets={'wall':wall.crop((0,0,1670,446)),'floor':floor.crop((0,190,1670,941))}
# Openings have their own coordinates and weather clips in scene space.
for name,box in [('moon',(237,83,469,338)),('entry',(575,38,743,217)),('bamboo',(1273,120,1651,369))]:
    assets[name]=room.crop(box)
cloth=source('design').crop((593,65,715,187))
assets['cloth']=cut(cloth,[(3,20),(117,0),(118,97),(66,108),(63,82),(61,109),(3,119)])
props=key(source('props'))
for i,name in enumerate('arc table couch lab archive journal window tower chair'.split()):
    x=i%3*512
    y=[0,312,658,1024]
    assets[name]=props.crop((x,y[i//3],x+512,y[i//3+1]))
def grid(name,n,m):
    img=key(source(name))
    w,h=img.width/n,img.height/m
    for row in range(m):
        for col in range(n):
            f=img.crop(tuple(round(s) for s in (w*col,h*row,w*(col+1),h*(row+1))))
            assets[f'{name}{row}{col}']=f
grid('team',4,4)
grid('cat',4,3)
grid('sit',4,3)
for n,name in enumerate(['assistant','researcher','reviewer']):
    portrait=assets[f'sit{n}0'].crop((94,0,277,183))
    portrait.resize((96,96),Image.Resampling.LANCZOS).save(art/(name+'.png'))
back=source('NE')
for i in range(8):
    assets[f'back{i}']=back.crop((512*i,0,512*(i+1),512)).resize((256,256),0)
for file,labels,w,h in [('cast-256',['idle','walk','','','pet'],256,256),
 ('planes-256',['type','write','typeTop','writeTop','research','review','researchTop','reviewTop'],256,256),
 ('dabao',['loaf','sleep'],192,144)]:
    src=Image.open(v1/(file+'.png')).convert('RGBA')
    for row,label in enumerate(labels):
        if not label:continue
        for j in range(8):
            assets[label+str(j)]=src.crop((w*j,h*row,w*(j+1),h*(row+1)))
for i in range(8):
    f=assets["pet"+str(i)].copy()
    assets["palm"+str(i)]=cut(f.copy(),[(148,132),(232,132),(232,176),(148,176)])
    assets["palm"+str(i)].putalpha(Image.fromarray(np.minimum(np.array(f.getchannel("A")),np.array(assets["palm"+str(i)].getchannel("A")))))
# Preserve anchor offsets. Frames are packed tightly, nearest sampling only.
def pack(name,entries):
    frames={}
    x=y=line=1
    atlas=Image.new('RGBA',(2048,4096))
    for label,im in sorted(entries,key=lambda pair:-pair[1].height):
        l,t,r,b=im.getbbox()
        tile=im.crop((l,t,r,b))
        if x+tile.width+1>2048:x,y,line=1,y+line+2,0
        # Pre-cut the stationary silhouette without moving packed anchors.
        if label in ('wall','floor'):
            edge=[(0,101),(298,0),(1252,0),(1670,99),(1670,446),(0,446)] if label=='wall' else [(0,0),(1670,0),(1670,700),(1619,740),(51,740),(0,700)]
            outer=cut(tile.copy(),edge)
            tile.putalpha(Image.fromarray(np.minimum(np.asarray(tile.getchannel('A')),np.asarray(outer.getchannel('A')))))
        atlas.paste(tile,(x,y))
        frames[label]=[x,y,r-l,b-t,l,t]
        x+=tile.width+2
        line=max(line,tile.height)
    assert y+line<=4096
    atlas=atlas.crop((0,0,2048,y+line))
    atlas.save(art/(name+'.png'))
    print(name,atlas.size,len(frames))
    return frames
bg= [(k,v) for k,v in assets.items() if k in 'wall floor moon entry bamboo cloth arc table couch lab archive journal window tower chair'.split()]
cast=[(k,v) for k,v in assets.items() if k not in dict(bg)]
for name,entries in [('room',bg),('actors',cast)]:
    (art/(name+'.json')).write_text(json.dumps(pack(name,entries)))
# Additional waist-up and feline poses. Retain full-resolution source sheets.
grid('daily',4,4)
grid('feline',4,4)
grid('ritual',4,4)
source('hills').convert('RGB').save(art/'hills.webp',quality=91,method=6)
# Remove the duplicate lower grip beneath the hand turning the page.
for label in ('ritual11','ritual12'):
    tile=assets[label]
    panel=ImageDraw.Draw(tile)
    panel.polygon([(86,266),(163,274),(164,304),(88,304)],fill='#260e1b')
    panel.polygon([(89,269),(160,276),(160,301),(91,300)],fill='#52202d')
    panel.line([(94,298),(93,273),(156,279),(156,299)],fill='#b66021',width=2)
    panel.line([(94,274),(126,277)],fill='#eda43a',width=1)
    panel.line([(88,267),(158,274)],fill='#f3c688',width=2)

poses=[]
for label,im in assets.items():
    if not label.startswith(('daily','feline','ritual')): continue
    tile=im.crop(im.getbbox())
    ratio=192/(tile.height if label.startswith('daily') else 284 if label.startswith('ritual') else tile.width)
    poses.append((label,tile.resize(tuple(round(k*ratio) for k in tile.size),Image.Resampling.NEAREST)))
# Cut along the hem, behind the wrist, rather than across the trouser crease.
# Polygon coordinates are local to the trimmed sources. Align on the waist.
for row,hem,left,right in [
 (2,[(0,205),(58,205),(68,191),(79,174),(106,174),(104,193),(152,193)],(52,108),(34,94)),
 (3,[(0,203),(30,203),(32,191),(60,192),(108,199),(148,199)],(47,108),(29,95))]:
    def trim(col):
        f=assets[f'team{row}{col}']
        return f.crop(f.getbbox())
    for hand,foot,dx in [(2,3,left[0]-right[0]),(3,2,right[0]-left[0])]:
        top,base=trim(hand),trim(foot)
        edge=hem if hand==2 else ([(0,205),(38,205),(46,199),(60,195),(74,189),(76,174),(91,174),(95,185),(119,185)] if row==2 else [(0,196),(35,196),(63,193),(96,196),(100,193),(127,193)])
        topmask=Image.new('L',top.size)
        ImageDraw.Draw(topmask).polygon([(0,0),*edge,(top.width,0)],255)
        bottom=Image.new('RGBA',(top.width+32,base.height))
        l,r=left if foot==2 else right
        start=173 if row==2 else 190
        bottom.paste(base.crop((l,start,r,209)),(16+dx+l,start))
        if row==2 and foot==3:
            # The passing hand overlaps the waistband on the source. Pack
            # just the fabric below it underneath the opposite coat flap.
            band=base.crop((39,197,75,202)).resize((36,23),Image.Resampling.NEAREST)
            bottom.paste(band,(16+dx+39,174))
        bottom.paste(base.crop((0,209,base.width,base.height)),(16+dx,209))
        top.putalpha(Image.fromarray(np.minimum(np.asarray(topmask),np.asarray(top.getchannel('A')))))
        bottom.alpha_composite(top,(16,0))
        poses.append((f'hem{row}{foot}',bottom))
# Free the right forearm for the two timed guest gestures.
for name,src,box in [('knock','sit20',(115,184,135,247)),('wave','reviewTop0',(87,102,113,125))]:
    f=assets[src]
    tile=f.crop(f.getbbox())
    tile.paste((0,0,0,0),box)
    poses.append((name,tile))
(art/'moments.json').write_text(json.dumps(pack('moments',poses)))
# Validate the actual shipping crop positions and imported contact evidence.
marks=json.loads((v1/'poses.json').read_text())
for i in range(8):
    x,y=marks['pet'][i]['palm']
    cx=round((539+(x-128)*.72-585)/.8+59)
    crown=int(np.where(np.asarray(assets['loaf'+str(i)])[:,cx,3]>0)[0][0])
    gap=590+(crown-126)*.8-(572.4+(y-230)*.72)
    assert -4<=gap<=0
    print(i,'palm gap',round(gap,2),'sole',assets['walk'+str(i)].getbbox()[3])
    for kind,points in [('type',marks['keys'][i]['hands']),('write',[marks['notes'][i]['tip']])]:
        for x,y in points:
            assert assets[kind+'Top'+str(i)].crop((x-6,y-6,x+6,y+6)).getbbox()
assert len({assets[f'idle{i}'].tobytes() for i in range(8)})>2


# Keep the packed hit data and PNGs in sync for offline builds.
if __name__ == "__main__":
    import runpy
    runpy.run_path(str(Path(__file__).with_name("masks.py")))
