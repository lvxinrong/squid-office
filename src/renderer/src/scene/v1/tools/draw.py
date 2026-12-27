"""Integer-only sprite and isometric drawing primitives."""
from PIL import Image,ImageDraw
from math import sin,cos,pi
from pathlib import Path
OUT=Path(__file__).resolve().parent.parent/'art'
OUT.mkdir(exist_ok=True)
ink='#231e2d'
paper='#fff2cf'
gold='#ffc258'
def start(w=256,h=256):
    global im,d
    im=Image.new('RGBA',(w,h))
    d=ImageDraw.Draw(im)
    return im
def oval(c,x,y,w,h):
    d.ellipse((x-w,y-h,x+w,y+h),c)
def rect(c,x,y,w,h):
    d.rectangle((x,y,x+w-1,y+h-1),c)
def poly(c,*pts):d.polygon(pts if isinstance(pts[0],tuple) else list(zip(pts[::2],pts[1::2])),c)
def line(c,*pts,w=1):d.line(pts if isinstance(pts[0],tuple) else list(zip(pts[::2],pts[1::2])),c,w,joint='curve')
def tube(c,r,*p):
    line(c,*p,w=2*r+1)
    for x,y in p:oval(c,x,y,r,r)
def add(p,x,y):return (p[0]+x,p[1]+y)
def badge(x,y,s=1):
    for c,v in [(ink,2),('#bd6324',1),(gold,0)]:
        poly(c, (x,y-(8+v)*s),(x+(7+v)*s,y),(x+(5+v)*s,y+(2+v)*s),(x+(5+v)*s,y+(5+v)*s),(x-(5+v)*s,y+(5+v)*s),(x-(5+v)*s,y+(2+v)*s),(x-(7+v)*s,y))
        for i in [-4,0,4]:
            line(c,(x+i*s,y+3*s),(x+(i+i//4)*s,y+8*s),w=(2+2*v)*s)
    for i in [-3,2]:rect(ink,x+i*s,y+s,2*s,2*s)
    line(paper,x-4*s,y-1*s,x,y-5*s,w=s)
