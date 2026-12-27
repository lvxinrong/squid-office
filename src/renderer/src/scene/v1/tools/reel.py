"""Encode the 32 headless preview samples as four loops and a contact sheet."""
from PIL import Image
from pathlib import Path
import sys
out=Path(sys.argv[1])
seq={'walk':[120,110,110,110]*2,'type':[135,115,130,125,135,125,130,180],
     'write':[175,145,165,160,190,240,110,340],'pet':[230,140,155,170,175,125,115,180]}
review=Image.new('RGB',(360*4,329*4),'#223034')
for r,(name,ms) in enumerate(seq.items()):
    src=[Image.open(out/f'{name}-{i}.png').convert('RGB') for i in range(8)]
    for j,i in enumerate((0,2,4,6)):
        review.paste(src[i].resize((358,327),0),(360*j,329*r))
    board=Image.new('RGB',(372*4,340*2))
    for j,im in enumerate(src):board.paste(im.resize((372,340),0),(372*(j%4),340*(j//4)))
    pal=board.quantize(255,dither=0)
    frames=[im.quantize(palette=pal,dither=0) for im in src]
    frames[0].save(out/(name+'.gif'),save_all=True,append_images=frames[1:],
                   duration=ms,loop=0,disposal=1,optimize=False)
    with Image.open(out/(name+'.gif')) as gif:
        assert gif.n_frames==8
        for i in range(8):
            gif.seek(i)
            assert gif.convert('RGB').tobytes()==frames[i].convert('RGB').tobytes()
review.save(out/'frames.png')
