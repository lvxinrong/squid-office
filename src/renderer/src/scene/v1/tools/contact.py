"""Check the raster contacts in V1’s 256 coordinate system; no changes to world state."""
import json
from pathlib import Path
import numpy as np
from PIL import Image

art=Path(__file__).resolve().parent.parent/'art'
data=json.loads((art/'poses.json').read_text())
def read(name):return np.asarray(Image.open(art/(name+'.png')))
cast=read('cast-256')
cat=read('dabao')
def frame(r,i):return cast[256*r:256*r+256,256*i:256*i+256]
def patch(f,x,y,n=5):return f[y-n:y+n+1,x-n:x+n+1,:]
def top(f,x):
    return int(np.where(f[:,x,3]>0)[0][0])
def head(f,ratio):
    x,y,r,b=Image.fromarray(f).getbbox()
    return f[y:y+ratio].tobytes()

report={'palmGap':[], 'walkSupport':[], 'notes':[], 'keys':[], 'headVariants':{},'headChangePct':{}, 'loss':{}}
for i in range(8):
    p=data['pet'][i]['palm']
    cx=round((539+(p[0]-128)*.72-585)/.8+59)
    crown=top(cat[:144,192*i:192*i+192],cx)
    gap=590+(crown-126)*.8-(572.4+(p[1]-230)*.72)
    assert -4<=gap<=0 and p[1]<176
    report['palmGap'].append(round(gap,2))
    # Compare actual soles near the marked point, ignoring swing in other half.
    x,y,j=data['walk'][i]['feet'][0]
    region=frame(1,i)[:,x-5:x+6,3]
    yy=int(np.where(region>0)[0].max())
    assert abs(y-yy)<=5,(i,yy,y)
    report['walkSupport'].append([round((12.5*i+[0,0,-1,0][j]+x)*.72,2),round((5*i+[0,-2,-3,-1][j]+yy)*.72,2)])
    info=data['notes'][i]
    tile=patch(frame(3,i),*info['tip'],6)
    paper=(tile[:,:,0]>224)&(tile[:,:,1]>196)&(tile[:,:,2]>150)
    nib=(tile[:,:,0]>165)&(tile[:,:,1]>90)&(tile[:,:,2]<125)
    report['notes'].append([*info['tip'],info['onPaper'],int(paper.sum()),int(nib.sum())])
    if info['onPaper']:assert paper.any() and nib.any(),(i,report['notes'][-1])
    checks=[]
    for pt,press in zip(data['keys'][i]['hands'],data['keys'][i]['press']):
        h=patch(frame(2,i),*pt,7)
        skin=(h[:,:,0]>205)&(h[:,:,1]>115)&(h[:,:,2]<182)
        keys=(h[:,:,2]>163)&(h[:,:,0]>130)&(h[:,:,2]>=h[:,:,0])
        checks.append([*pt,press,int(skin.sum()),int(keys.sum())])
        if press:assert keys.any() and skin.any()
    report['keys'].append(checks)
for r,name in enumerate(('idle','walk','keys','notes','pet')):
    report['headVariants'][name]=len({head(frame(r,i),50) for i in range(8)})
    rows=[]
    for i in range(8):
        t=frame(r,i)
        y=int(np.where(t[:,:,3]>0)[0].min())
        rows.append(t[y:y+50].astype(float))
    def change(t):
        union=(rows[0][:,:,3]+t[:,:,3])>0
        return float((abs(t-rows[0]).mean(axis=2)[union]>16).mean())
    report['headChangePct'][name]=round(100*max(map(change,rows)),2)
for n in (64,128,256):
    atlas=read('cast-'+str(n))
    for row in (0,1):
        crops=[atlas[n*row:n*(row+1),n*i:n*(i+1)] for i in range(8)]
        variants=len({head(t,n//5) for t in crops})
        assert variants==1,(n,row,variants)
    source=np.asarray(Image.open(art.parent/'tools/source/idle.png').crop((0,0,512,512))).astype(float)
    f=Image.open(art/f'frame-{n}.png')
    assert f.tobytes()==Image.open(art/f'cast-{n}.png').crop((0,0,n,n)).tobytes()
    decoded=np.asarray(f.resize((512,512),0)).astype(float)
    union=(decoded[:,:,3]>0)|(source[:,:,3]>0)
    report['loss'][n]=dict(rgbaMAE=round(float(abs(source-decoded)[union].mean()),2),alphaXor=int((source[:,:,3]!=decoded[:,:,3]).sum()))
print(json.dumps(report,indent=2))
