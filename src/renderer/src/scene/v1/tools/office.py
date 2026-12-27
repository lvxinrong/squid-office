"""The west reading room. Axes (-1,.5) and (1,.5), vertical height in pixels."""
from draw import *
from random import Random
rng=Random(91)
choice=rng.choice
rand=rng.randint
K='#362330';B='#6e3933';D='#4e2d32';R='#ae5536';T='#d07a4c';Y='#f1ab65';P='#ffda91'
blue=('#438887','#265466','#183749')
oak=(Y,'#ab5c3b','#894333')
nut=('#ab6141','#793a32','#502737')
cream=('#ffe5b1','#cd9461','#ae6447')
red=('#d67550','#ac473b','#793134')
books=['#e6b251','#397a76','#c3573e','#c68a60','#734253','#a1aea2','#49627a','#e5c993']
def iso(x,y,a,b,h,pal,edge=K):
    t,l,r=pal
    u=(x-a,y+a//2);v=(x+b,y+b//2);f=(x+b-a,y+(a+b)//2)
    U,V,F=[add(p,0,-h) for p in (u,v,f)];o=(x,y-h)
    poly(l,u,f,F,U);poly(r,f,v,V,F);poly(t,o,U,F,V)
    if edge:
        line(edge,o,U,u,f,v,V,o,w=2)
        line(edge,U,F,V);line(edge,F,f)
        line('#ffdf9a' if t in [Y,T,P] else t,add(U,1,0),add(F,0,-1),add(V,-1,0))
def deck(x,y,a,b,c):
    poly(c,x,y,x-a,y+a//2,x+b-a,y+(a+b)//2,x+b,y+b//2)
def shade(x,y,a,b):
    deck(x,y,a+9,b+8,'#95543f')
    deck(x,y+3,a+4,b+3,'#763f37')
def carpet(x,y,a,b,warm=False):
    colors=['#99523f','#c06648','#813935','#e79458','#eab775','#b54f37'] if warm else ['#99543c','#30515b','#203843','#7ca790','#ffcc7a','#326b70']
    for k,c in zip([0,3,7,10,13,16],colors):deck(x,y+k,a-2*k,b-2*k,c)
    for i in range(29,a-19,28):
        for j in range(29,b-19,28):
            v=x+j-i;w=y+(i+j)//2
            deck(v,w,7,7,'#cf7049' if warm else '#428080')
            if i==29 or j==29:deck(v,w+2,3,3,'#eead61')
    for i in range(4,a,7):line(cream[0],x+b-i-1,y+(b+i)//2,x+b-i+4,y+(b+i)//2+3,w=2)
def pile(x,y,n):
    for i in range(n):
        a=x+rand(-2,2);b=y-i*7;c=choice(books)
        iso(a,b,23,32,7,(c,'#f1c697',c))
        line('#aa7856',a-19,b+9,a+8,b+23)
        line(paper,a+6,b+2,a+17,b+8,w=2)
def cup(x,y,c='#44847c'):
    oval(D,x,y,13,6)
    oval(K,x+10,y-8,6,6);oval(c,x+10,y-8,4,4);oval(T,x+10,y-8,2,2)
    rect(K,x-10,y-17,21,17);oval(K,x,y-2,10,5)
    rect(c,x-8,y-16,17,16);oval(c,x,y-3,8,4);rect('#ffe6aa',x-6,y-11,2,8)
    oval(paper,x,y-16,10,5);oval(D,x,y-16,8,3)
def plant(x,y,s=1):
    def leaf(c,u,v,a,b,r):oval(c,x+round(u*s),y+round(v*s),round(a*s),round(b*s))
    leaf('#814534',0,0,34,14,0)
    for j in range(42):
        w=round((18+j//6)*s);l=round(y-j*s)
        line('#633236',x-w,l,x+w,l,w=2);line('#b74d37',x-w+2,l,x+w-5,l,w=2)
        line('#df7042',x-w+3,l,x+3,l,w=2)
        if j%21<4:line('#f9aa57',x-w+2,l,x+w-2,l,w=2)
    leaf(D,0,-41,25,11,0);leaf('#ffb45c',0,-42,24,10,0);leaf(D,0,-42,20,7,0)
    for i in range(18):
        u=rand(-41,41);v=rand(-116,-61);q=1 if u>0 else -1
        a=x+round(u*s);b=y+round(v*s)
        line('#224039',x,y-round(40*s),a,b,w=max(1,int(3*s)))
        def pts(arr):return [(a+round(q*m*s),b+round(n*s)) for m,n in arr]
        poly('#193f39',*pts([(0,13),(-9,-6),(-5,-18),(5,-22),(19,-23),(15,-4)]))
        poly(choice(['#3a7853','#64994d','#7eac53','#48824b']),*pts([(0,9),(-6,-6),(-3,-15),(16,-21),(11,-6)]))
        line('#b1c753',*pts([(0,8),(2,-7),(13,-17)]),w=max(1,int(2*s)))
        line('#a8bf51',*pts([(2,-4),(8,-5)]))
def lamp(x,y,h):
    oval(K,x,y,21,10);oval('#b06b37',x,y-3,18,8);oval('#ffe695',x,y-5,13,6)
    rect(K,x-4,y-h,9,h);rect('#df9347',x-2,y-h,4,h-4)
    y-=h
    poly(K,x-21,y-30,x+21,y-30,x+34,y+10,x-34,y+10)
    poly('#f6a94e',x-18,y-28,x+19,y-28,x+31,y+10,x-31,y+10)
    poly('#ffe78e',x-16,y-28,x+4,y-28,x+14,y+10,x-27,y+10)
    oval('#ffce72',x,y-28,19,6);oval(K,x,y+9,34,9);oval('#fff3b4',x,y+8,32,7)
    line('#f9cc72',x+15,y+12,x+15,y+34);oval(Y,x+15,y+34,3,4)
def window(x,y,w,h):
    for i in range(w):
        a=x+i;b=y-i//2
        line(K,a,b-6,a,b+h+7)
        if i<7 or i>w-8:continue
        for j,c in enumerate(['#6c94b0','#7fafc6','#93c0cd','#add6d6','#cbe3cd','#f9ddad','#ffbc7b','#ff9b58']):
            line(c,a,b+j*14,a,b+14+j*14)
        line('#f7c385',a,b+110,a,b+h)
        if i%16==7:z=rand(75,108)
        line('#758aa3',a,b+z,a,b+h)
        if i%6==0:
            for t in range(z+5,h,8):rect('#ffd78d',a,b+t,2,3)
        k=round(109+6*sin(i/21))
        line('#3b6473',a,b+k,a,b+h)
    for i in range(60):
        a=rand(13,w-20);b=y-a//2+rand(87,124)
        oval(choice(['#295160','#507963','#699365','#c8874c','#e3a959']),x+a,b,rand(4,13),rand(5,10))
    for j in [0,38,h]:
        line(K,x,y+j,x+w,y+j-w//2,w=8);line('#a35b3d',x,y+j-1,x+w,y+j-w//2-1,w=3)
    for i in range(0,w+1,w//4):
        a=x+i;b=y-i//2
        rect(K,a-4,b-4,10,h+9);rect('#ad5e3c',a-2,b-4,5,h+6);rect('#ffd577',a-2,b,2,h)
    iso(x+w+8,y+h+4-w//2,w+18,19,9,oak)
    for i in [0,w-14]:
        a=x+i;b=y-i//2
        poly('#873f34',a-9,b-7,a+21,b-17,a+12,b+67,a+18,b+h-11,a-10,b+h+2)
        for j,c in enumerate(['#ba563b','#ec7941','#ee9956']):
            line(c,a+j*8-7,b-6,a+j*5-6,b+65,a+j*7-5,b+h-7,w=5)
        rect(gold,a-9,b+62,23,6)
def shelf(x,y,w):
    shade(x,y,47,w)
    iso(x,y,42,w,164,nut)
    for j in range(4):
        l=y-j*38
        iso(x-42,l+21,4,w,38,('#783535','#3d2a30',D))
        for i in range(6,w-12,10):
            a=x-46+i;b=l+22+i//2
            c=choice(books)
            h=rand(22,33)
            poly(c,a,b,a+8,b+4,a+8,b+4-h,a,b-h)
            line('#ffd997',a+1,b-h+6,a+7,b-h+9,w=2)
            if i%3:line('#fcd681',a+2,b-4,a+6,b-2)
        iso(x-44,l+22,6,w,4,oak)
    for i in range(0,w+1,w//3):iso(x-43+i,y+21+i//2,7,6,160,oak)
    iso(x-2,y-155,51,w+6,10,oak)
def chair(x,y):
    oval('#713c34',x,y,53,21)
    for u in [-1,1]:
        line(K,x-u*34,y-14,x+u*34,y+14,w=7)
        oval(K,x+u*34,y+14,6,5)
    rect(K,x-6,y-39,12,41)
    iso(x,y-55,46,46,14,blue)
    iso(x-4,y-56,44,11,68,blue)
    iso(x-5,y-119,43,9,4,('#63a49b','#418384',V))
    line('#68b6a7',x-43,y-91,x-13,y-106,w=3)
V='#153643'
def desk():
    im=start(256,256)
    x=85;y=155
    # local back edge x=153, y=65
    for u,v in [(7,7),(122,7),(122,73),(7,73)]:
        a=x+68-u+v;b=y-22+(u+v)//2
        iso(a,b,10,10,65,nut);iso(a,b-4,10,10,4,oak)
    iso(x+68-89,y+23,40,68,54,nut)
    for j in range(3):
        iso(x-60,y+42-j*17,5,65,15,oak)
        line(gold,x-42,y+44-j*17,x-32,y+49-j*17,w=2)
    iso(x+68,y-81,136,86,11,oak)
    iso(x+68,y-90,136,86,3,cream)
    for i in range(8,86,15):line('#e5ae76',x-68+i,y-25+i//2,x+66+i,y-92+i//2)
    pile(x-34,y-36,2);cup(x+118,y-49)
    iso(x+81,y-67,24,22,5,blue);iso(x+82,y-73,9,9,25,blue)
    for j in range(71):
        a=x+57+j;b=y-102-j//2
        line(K,a,b,a,b+56)
        if 3<j<69:line('#334761',a,b+3,a,b+52)
        if 8<j<68:line('#29304a',a,b+6,a,b+51)
        if 10<j<66:line('#405774',a,b+8,a,b+11)
    for j in range(6):
        a=x+71;b=y-94+j*6
        for z,c in [(0,'#64e2cf'),(12,Y if j%3 else '#f0aa77')]:
            n=7 if not z else 8+j*4
            line(c,a+z,b-z//2,a+z+n,b-(z+n)//2,w=2)
    # brass handle, label and pencil cup
    for j in range(3):
        x0=43;y0=189-j*17
        line(D,x0-4,y0-3,x0+10,y0+4,w=4);line(Y,x0-4,y0-4,x0+10,y0+3,w=2)
    poly('#b4683e',94,151,124,136,137,143,107,159)
    poly('#ffe697',94,149,124,134,137,141,107,157)
    line(R,103,148,120,140,w=2)
    line('#3c3540',122,155,155,138,w=3);line('#da8130',130,152,145,144,w=2)
    return im
def sofa(x,y):
    shade(x,y,70,170)
    iso(x,y-4,70,170,32,blue)
    iso(x,y-4,17,170,98,blue)
    for i in range(2):
        a=x+i*75+10;b=y+i*37
        iso(a-18,b-31,50,73,13,('#519994','#386d69','#306268'))
        iso(a-16,b-40,16,72,52,('#68ada1','#388781','#21555e'))
        line('#9ac0a2',a-31,b-81,a+38,b-46,w=2)
        for j in [0,1]:oval(V,a-12+34*j,b-54+17*j,3,2)
    for j in [0,153]:iso(x-12+j,y+6+j//2,58,17,62,blue)
    poly(D,x-12,y-69,x+25,y-57,x+13,y-16,x-28,y-33)
    poly('#e17d38',x-11,y-65,x+21,y-55,x+11,y-20,x-24,y-34)
    line('#ffcf76',x-10,y-61,x+13,y-51,x+7,y-26,x-19,y-35,x-10,y-61,w=2)
def stool(x,y):
    oval('#7c433a',x,y,34,17)
    for i in [-20,0,20]:
        rect(K,x+i-4,y-29,8,28+(i==0)*11)
    for c,a,b in [(K,29,33),(B,32,31),('#bf603d',39,32),('#e59154',43,27)]:oval(c,x,y-a,b,b//2)
    line(Y,x-19,y-47,x-5,y-52,w=2)
def room():
    im=start(1536,984)
    iso(768,260,720,720,38,nut);iso(768,237,720,720,17,oak)
    def pt(a,b):return 768-a+b,220+(a+b)//2
    for i in range(0,720,16):
        for j in range(-96+i%5*16,720,96):
            t=max(0,j);n=min(720,j+96)-t
            if not n:continue
            v,z=pt(i,t);deck(v,z,16,n,'#9e5743')
            deck(v,z,15,n-1,choice(['#cc7d4c','#d48952','#dd915e','#d88852','#d4874c']))
            line('#f0a766',pt(i,t),pt(i,t+n-1))
            for _ in range(3):
                off=rand(3,13);st=rand(0,n-1);en=min(n-1,st+rand(8,30))
                line(choice(['#e59857','#c37346']),pt(i+off,t+st),pt(i+off,t+en))

    iso(768,220,720,14,198,('#e89a5a','#456870','#484250'))
    iso(768,220,14,720,198,('#e89a5a','#484250','#29495a'))
    for i in range(0,710,18):
        for sign,c in [(-1,'#395561'),(1,'#243f50')]:
            a=768+sign*i;b=234+i//2
            line(c,a,b,a,b-195,w=2)
            rect('#613639',a-9,b-51,18,51)
            rect('#8d4938',a-8,b-51,14,51)
    for j in (0,47,187,198):
        iso(768,220-j,720,18,8,oak if j else nut);iso(768,220-j,18,720,8,oak if j else nut)
    for i in [-702,0,702]:iso(768+i,219+abs(i)//2,18,18,204,oak)
    window(139,378,192,124);window(389,251,256,124)
    plant(366,447,.63)
    # brass clock
    x,y=702,151
    for c,w,h in [(K,42,48),('#ad6b3d',39,45),('#ffcb67',36,42),(D,33,39),(paper,31,37)]:oval(c,x,y,w,h)
    for i in range(12):
        r=i*pi/6;oval(B,x+round(27*cos(r)),y+round(31*sin(r)),2,2)
    line(K,x-15,y-5,x,y,x+15,y-20,w=4);oval(R,x,y,4,4)
    # institute insignia & five pinned notes
    for j in range(146):
        a=818+j;b=86+j//2
        line(K,a,b,a,b+103)
        if 2<j<143:line(Y,a,b+3,a,b+100)
        if 7<j<138:line('#14344c',a,b+8,a,b+96)
    badge(885,171,4)
    for i in [-1,1]:
        for j in [0,1,2]:
            a=885+i*(42+j*5);b=171+(a-885)//2
            line('#ffac53',a,b-8+j*6,a+5,b-6+j*6,w=2)
    for j in range(180):
        a=997+j;b=180+j//2
        line(K,a,b,a,b+94)
        if 3<j<177:line('#c0784c',a,b+4,a,b+89)
    for i in range(5):
        a=1010+i*32;b=213+i*16+rand(-9,9)
        poly(choice([paper,'#ffe387','#a3d3c3']),a,b,a+25,b+12,a+25,b+47,a,b+35)
        oval(R,a+11,b+11,3,3)
        for j in range(3):line(L,a+6,b+16+j*5,a+20,b+23+j*5)
    shelf(1227,461,204);plant(1414,573,1.1)
    carpet(252,467,138,227,True);sofa(179,526)
    lamp(131,563,138)
    carpet(787,479,214,226)
    stool(713,561);stool(880,584)
    for i in [-65,65]:rect(K,797+i,569,11,56)
    for j,c in enumerate([K,D,R,Y,'#ffcf85']):oval(c,797,578-j*4,112,56)
    for j in range(4):line('#e5a166',742+j*16,538-j*6,824+j*18,579-j*7)
    pile(753,553,2);cup(845,559,'#be6334');plant(795,549,.45)
    stool(748,670);stool(891,647)
    # reading table
    carpet(1133,524,162,120,True)
    stool(1051,631);stool(1152,648)
    for i in [-1,1]:rect(K,1114+i*57,556,13,62)
    iso(1148,575,132,74,35,nut);iso(1148,549,132,74,12,oak);pile(1157,557,4);lamp(1113,562,57)
    deck(1085,574,40,28,W);line(L,1065,584,1093,598,w=2)
    # cat nook and low scratcher
    carpet(713,712,147,142,True)
    oval('#894334',738,822,89,43)
    for c,t,a,b in [(D,0,84,39),('#a95856',7,83,38),('#f4a491',14,80,35),('#bb6e66',13,68,27),('#da8580',8,61,21)]:oval(c,738,819-t,a,b)
    oval('#436480',780,799,31,19)
    iso(625,773,43,47,9,oak);rect(D,619,676,20,102);rect('#f7bf6d',622,678,13,99)
    for j in range(17):line(R,622,696+j*5,634,691+j*5)
    iso(627,663,40,44,14,oak);line(K,661,679,661,717,w=2);oval('#d44132',661,723,8,9)
    for a,b in [(840,802),(881,783)]:
        oval(D,a,b,20,9);oval('#497e8c',a,b-5,19,10);oval(paper,a,b-9,18,8);oval('#8ed4d0' if a==840 else '#8b493d',a,b-9,14,6)
    plant(965,726,1.05);plant(462,712,.86)
    for x,y in [(508,411),(798,348),(1000,424)]:
        shade(x+64,y-19,134,78);chair(x,y)
    # Sun patches and plinth inlay
    for sign in [-1,1]:
        for i in range(0,695,58):
            x=768+i*sign;y=940-i//2
            line('#693539',x,y+3,x,y+30,w=2)
            line('#ffb956',x,y+1,x+sign*55,y-26,w=2)
            oval('#d7945e',x+sign*28,y+1,2,2)
    light=start(1536,984)
    for i in range(4):
        x=398+i*63;y=433-i*31
        deck(x+52,y-26,48,260,'#ffdf8622')
        deck(x+52,y-26,48,128,'#ffe6a423')
    for x,y,r in [(131,420,111),(1113,498,92)]:
        for t in range(14):
            oval((255,180,66,round(64*t/13)),x,y,r-5*t,r-5*t)
    for x,y in [(508,411),(798,348),(1000,424)]:
        oval('#592d2a45',x+45,y+27,114,53)
    light.save(OUT/'light.png')
    return im
L='#ad795f';W=paper
if __name__=='__main__':
    room().save(OUT/'hall.png')
    desk().save(OUT/'desk.png')
