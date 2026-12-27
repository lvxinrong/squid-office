"""Assemble Inky and the team from approved RGBA sheets, without network access."""
from pathlib import Path
import json
import numpy as np
from PIL import Image, ImageDraw

SRC=Path(__file__).parent/'source'
OUT=SRC.parent.parent/'art'
def rgba(w=256,h=256):
    return Image.new('RGBA',(w,h))
def hard(im):
    a=np.array(im.convert('RGBA'))
    a[a[:,:,3]<160]=0
    a[a[:,:,3]>=160,3]=255
    return Image.fromarray(a)
def cut(name):
    im=Image.open(SRC/(name+'.png'))
    return [hard(im.crop((443*(i%4),443*(i//4),443*(i%4+1),443*(i//4+1)))) for i in range(8)]
raw={k:cut(k) for k in ['keys','notes','team','pet','cat']}
p0={k:Image.open(SRC/(k+'.png')) for k in ['idle','SE']}
def tile(t,w,offset):
    f=rgba()
    f.paste(hard(t.resize((w,w),Image.Resampling.BOX)),offset)
    return f
def region(t,b,points):
    m=Image.new('L',t.size)
    ImageDraw.Draw(m).polygon(points,255)
    t.paste(b,(0,0),m)
def seated(name,i):
    note=name in ('reviewer','notes')
    team=name in ('researcher','reviewer')
    if team:
        start=4 if note else 0
        frames=raw['team'][start:start+4]
        j=[0,1,2,1,0,2,3,1][i]
    else:
        frames=raw[name]
        j=i
    t=frames[0].copy()
    src=frames[j]
    # Retain the fixed keyboard, book cover and trousers outside each hand's travel.
    if note:
        region(t,src,[(70,231),(163,222),(187,208),(276,283),(280,314),(221,326),(176,315),(84,309)])
    else:
        region(t,src,[(97,233),(163,228),(256,236),(256,295),(222,302),(100,300)])
        region(t,src,[(258,214),(351,220),(327,284),(264,276)])
    if i==6:
        l,t0,r,b=(172,120,282,170) if not note else (190,120,300,174)
        if team:l,t0,r,b=148,110,277,173
        t.paste(src.crop((l,t0,r,b)),(l,t0))
    # Silhouette split at the object silhouette, not the horizontal middle of the actor.
    mask=Image.new('L',t.size)
    edge=[(0,277),(134,309),(170,307),(226,356),(285,336),(295,358),(316,354),(320,327),(382,304)] if note else [(0,271),(150,294),(183,304),(233,335),(352,286)]
    ImageDraw.Draw(mask).polygon([(0,0),(443,0),(443,280)]+edge[::-1],255)
    fore=rgba(443,443);fore.paste(t,mask=mask)
    back=rgba(443,443);back.paste(t,mask=mask.point(lambda x:255-x))
    size=214
    offset=(29,24)
    back,fore=[tile(s,size,offset) for s in (back,fore)]
    fused=Image.alpha_composite(back,fore)
    def pt(x,y):return [round(29+x*size/443),round(24+y*size/443)]
    meta={}
    if name=='notes':
        tip=[(217,308),(230,303),(246,300),(254,294),(258,293),(229,285),(214,287),(212,306)][i]
        meta=dict(tip=pt(*tip),onPaper=i in [0,1,2,3,4,7])
    if name=='keys':
        a=[293,267,266,293,294,267,267,293][i]
        b=[255,254,273,252,257,255,274,252][i]
        meta=dict(hands=[pt(222,a),pt(300,b)],press=[a>280,b>262])
    return fused,back,fore,meta

def pet(i):
    # Reject the generated end poses which switched arms. Hold the second hand on the knee.
    j=[1,2,3,4,5,6,6,1][i]
    frames=raw['pet']
    t=frames[1].copy()
    region(t,frames[j],[(124,227),(201,219),(286,232),(440,211),(440,302),(272,303),(188,318),(124,300)])
    if i==6:t.paste(frames[6].crop((204,146,330,198)),(204,146))
    x=[333,365,381,376,334,320,320,333][i]
    y=[274,267,263,283,276,277,277,274][i]
    # Align the palm to the crown while preserving the elbow and face.
    Y,X=np.mgrid[:443,:443]
    shift=[-10,4,10,10,3,-17,-18,-8][i]
    dy=(282+shift-y)*np.clip((X-215)/86,0,1)*np.minimum(np.clip((Y-218)/30,0,1),np.clip((327-Y)/34,0,1))
    t=Image.fromarray(np.asarray(t)[np.rint(Y-dy).astype(int),X])
    f=tile(t,192,(32,46))
    px=round(32+x*192/443)
    col=np.asarray(f)[132:176,px,:]
    py=int(np.where((col[:,0]>187)&(col[:,1]>104))[0].max())+134
    return f,None,None,dict(palm=[px,py])
def stable_head(t,name,i,size):
    # Align the source to the reference crown before sampling. Otherwise odd
    # offsets alternate even/odd rows of the exact same underlying artwork.
    ref=p0['SE' if name=='walk' else name].crop((0,0,512,512))
    dy=t.getbbox()[1]-ref.getbbox()[1]
    unit=512//size
    d=max(1-ref.getbbox()[1]//unit,round(dy/unit))
    cell=t.resize((256,256),0).resize((size,size),0)
    aligned=t.crop((0,dy,512,512+dy)).resize((256,256),0).resize((size,size),0)
    stop=round(196/unit)
    cell.paste(aligned.crop((0,0,size,stop)),(0,d))
    return cell

def human(name,i):
    if name=='pet':return pet(i)
    if name not in ('idle','walk'):return seated(name,i)
    t=p0['SE' if name=='walk' else name].crop((512*i,0,512*(i+1),512))
    meta={}
    if name=='walk':
        # Screen-space sole markers in the signed-off 512 sheet. First 4 near, last 4 far.
        ground=[(285,505),(260,500),(237,491),(210,477),(300,496),(275,491),(250,482),(222,460)]
        x,y=ground[i]
        meta['feet']=[[round(x/2),round(y/2),i%4]]
    return stable_head(t,name,i,256),None,None,meta
def cat(i,r):
    seq=[[0,0,1,2,2,1,0,3],[4,5,6,7,7,6,5,4]][r]
    t=raw['cat'][seq[i]]
    f=rgba(192,144)
    f.paste(hard(t.resize((141,141),Image.Resampling.BOX)),(15,17 if r else 5))
    return f

def build():
    names=['idle','walk','keys','notes','pet','researcher','reviewer']
    frames={(r,i):human(name,i) for r,name in enumerate(names) for i in range(8)}
    meta={n:[] for n in names}
    for size in [64,128,256]:
        sheet=rgba(8*size,7*size)
        split=rgba(8*size,8*size)
        for (r,i),(t,b,f,mark) in frames.items():
            cell=t.resize((size,size),0)
            if r<2 and size<256:
                src=p0['SE' if r else 'idle'].crop((512*i,0,512*(i+1),512))
                cell=stable_head(src,names[r],i,size)
            sheet.paste(cell,(i*size,r*size))
            if i==r==0:
                cell.save(OUT/f'frame-{size}.png')
                assert cell.tobytes()==sheet.crop((0,0,size,size)).tobytes()
            if b:
                row={2:0,3:1,5:4,6:5}[r]
                for j,plane in enumerate([b,f]):
                    split.paste(plane.resize((size,size),0),(i*size,(row+2*j)*size))
                assert Image.alpha_composite(b,f).tobytes()==t.tobytes()
            if size==256:meta[names[r]].append(dict(mark,bounds=t.getbbox()))
        sheet.save(OUT/f'cast-{size}.png');split.save(OUT/f'planes-{size}.png')
    cats=rgba(1536,288)
    for i in range(8):
        for r in [0,1]:cats.paste(cat(i,r),(192*i,144*r))
    cats.save(OUT/'dabao.png')
    (OUT/'poses.json').write_text(json.dumps(meta,indent=1))
if __name__=='__main__':build()
