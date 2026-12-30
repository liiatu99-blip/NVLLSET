"""Render the NVLLSET brand film with Pillow, NumPy and FFmpeg."""
from pathlib import Path
from functools import lru_cache
from tempfile import TemporaryDirectory
import math
import subprocess as sp
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT.parent / 'public/assets'
OUT = ROOT / 'NVLLSET-一切的起点.mp4'
W, H, FPS, LENGTH = 1920, 1080, 30, 44
INK, CLAY, GREY = '#292821', '#bb5737', '#605e54'
SERIF = '/System/Library/Fonts/Supplemental/Songti.ttc'
LATIN = '/System/Library/Fonts/Supplemental/Georgia.ttf'
SANS = '/System/Library/Fonts/HelveticaNeue.ttc'
TAU = math.tau
STOPS = [0, 5, 11, 17, 23, 29, 35, 39.5, 44]


def ease(x):
    x = max(0, min(1, x))
    return x*x*(3-2*x)


@lru_cache(128)
def font(size, family):
    return ImageFont.truetype(family, size, index=6 if family == SERIF else 0)


@lru_cache(180)
def lettering(words, size, color, family):
    f = font(size, family)
    x, y, r, b = f.getbbox(words)
    im = Image.new('RGBA', (r-x+8, b-y+8))
    ImageDraw.Draw(im).text((4-x, 4-y), words, font=f, fill=color)
    return im


def words(im, xy, label, size, color=INK, family=SERIF, center=False):
    glyph = lettering(label, size, color, family)
    x, y = xy
    if center:
        left, _, right, _ = glyph.getchannel('A').getbbox()
        x = round(x - (left + right - 1) / 2)
    im.paste(glyph, (int(x), int(y)), glyph)


def stroke(draw, cx, cy, radius, fraction, color=CLAY, width=5, start=-1.3):
    pts = []
    for i in range(290):
        a = start + TAU*fraction*i/289
        r = radius*(1+.012*math.sin(3*a+.2)+.005*math.sin(7*a))
        pts.append((cx+r*math.cos(a), cy+.977*r*math.sin(a)))
    draw.line(pts, fill=color, width=width, joint='curve')


def paper():
    y,x=np.mgrid[:H,:W]
    grain=np.random.default_rng(11).normal(0,1.25,(H,W)) + 3*np.exp(-((x-940)**2+(y-420)**2)/810000)
    return Image.fromarray(np.uint8(np.clip(np.array([244,240,229])+grain[:,:,None],0,255)))


def score(path):
    sr=44100
    sound=np.zeros((sr*LENGTH,2))
    rng=np.random.default_rng(39)
    def note(at, freq, duration, amp, pan, bass=False):
        offset=int(sr*at)
        t=np.arange(min(int(sr*duration),len(sound)-offset))/sr
        if len(t)==0:return
        attack=.03 if bass else .008
        env=(1-np.exp(-t/attack))*np.exp(-t/(duration*.26))*np.minimum(1,(duration-t)/.08)
        sig=(np.sin(TAU*freq*t)+.30*np.sin(TAU*2.002*freq*t)*np.exp(-t/.6)+.12*np.sin(TAU*3*freq*t))*env*amp
        sound[offset:offset+len(t)] += sig[:,None]*np.array([1-pan,pan])
    for bar,chord in enumerate([(50,57,62,66),(47,54,59,62),(43,50,57,59),(45,52,57,61)]*3):
        for j,midi in enumerate(chord):
            at=bar*4+j*.68
            if at>41:continue
            note(at,440*2**((midi-69)/12),4,.26 if j==0 else .16,.33+.12*j,j==0)
            if bar>1 and j in (1,3):note(at+.32,440*2**((midi-57)/12),1.2,.08,.68)
    for at in STOPS[1:-1]:
        n=int(.32*sr); t=np.arange(n)/sr
        brush=np.diff(rng.normal(size=n+1))*.014*np.sin(np.pi*t/.32)**2
        k=int((at-.23)*sr); sound[k:k+n]+=brush[:,None]
    note(40.3,293.665,3.7,.34,.5)
    for delay,gain in [(.17,.15),(.32,.09)]:
        n=int(sr*delay); sound[n:]+=gain*sound[:-n,::-1]
    sound[-sr:]*=np.linspace(1,0,sr)[:,None]
    with wave.open(str(path),'wb') as f:
        f.setparams((2,2,sr,0,'NONE','not compressed'))
        f.writeframes(np.int16(sound/np.max(abs(sound))*.82*32767).tobytes())


def frame_reader(src, start, size, count):
    w,h=size
    cmd=['ffmpeg','-v','error','-ss',str(start),'-i',str(src),'-an','-vf',f'fps={FPS},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}', '-frames:v',str(count),'-pix_fmt','rgb24','-f','rawvideo','-']
    proc=sp.Popen(cmd,stdout=sp.PIPE)
    try:
        for _ in range(count):
            buf=proc.stdout.read(w*h*3)
            if len(buf)!=w*h*3: raise RuntimeError(f'Short clip: {src}')
            yield Image.frombytes('RGB',size,buf)
    finally:
        proc.stdout.close();proc.wait()


def render():
    ground=paper()
    logo=Image.open(ASSETS/'img/logo-banner.png').convert('RGBA')
    logo=logo.crop(logo.getbbox()); logo.thumbnail((225,188),Image.Resampling.LANCZOS)
    # Measure the full opening ring and the closing symbol above the wordmark.
    ring = Image.new('L', (W, 600))
    stroke(ImageDraw.Draw(ring), 958, 364, 131, 1, 255, 12)
    left, _, right, _ = ring.getbbox()
    opening_axis = (left + right - 1) / 2
    symbol = logo.getchannel('A').crop((0, 0, logo.width, round(logo.height * .79)))
    left, _, right, _ = symbol.point(lambda alpha: 255 if alpha >= 128 else 0).getbbox()
    closing_axis = (W - logo.width) // 2 + (left + right - 1) / 2
    shot=Image.open(ASSETS/'cases/sds-chatgpt-1.webp').convert('RGB')
    panel=(1064,665); px,py=771,192
    clips={1:('cases/sds.mp4',.6),3:('cases/cassell.mp4',5.2),4:('cases/alogon.mp4',3),5:(ROOT / 'studio.mp4',0)}
    lines={
        1:('三得盛  /  厦门','一家球包工厂，','怎样被找到？','当采购商问 AI，','谁会出现在回答里？'),
        3:('守夜人论坛','一个爱好，','长成了社区。','15 万用户的同人论坛，','也是我们试验新交互的地方。'),
        4:('Alogon  /  智能选品','这个商品，','卖一单赚多少？','调一次售价，看毛利如何变化。','画面为合成数据演示。'),
        5:('空集  /  推文创作','一杯咖啡，','怎么写上新？','写下今天想分享的事，','用品牌自己的口吻发声。')}
    with TemporaryDirectory() as tmp:
        wav = OUT if OUT.exists() else Path(tmp)/'score.wav'
        if not wav.exists(): score(wav)
        target = OUT.with_suffix('.render.mp4')
        cmd=['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-i',str(wav),'-map','0:v','-map','1:a','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','copy' if wav == OUT else 'aac','-movflags','+faststart',str(target)]
        enc=sp.Popen(cmd,stdin=sp.PIPE)
        for s,(a,b) in enumerate(zip(STOPS,STOPS[1:])):
            count=round((b-a)*FPS)
            stream=frame_reader(ASSETS/clips[s][0],clips[s][1],panel,count) if s in clips else None
            for n in range(count):
                t=n/FPS; im=ground.copy(); d=ImageDraw.Draw(im)
                u=ease(t/.85); dy=round(28*(1-u))
                if s==0:
                    stroke(d,958,364,131,ease(t/1.4),INK,12)
                    q=ease((t-.8)/.65)
                    d.line((866,483,866+192*q,483-240*q),fill=CLAY,width=16)
                    if t>1.2: words(im,(opening_axis,575+24*(1-ease((t-1.2)/.7))),'是一切的起点',106,center=True)
                    if t>2: words(im,(opening_axis,758),'NVLLSET',36,GREY,LATIN,True)
                elif s in clips:
                    img=next(stream)
                    mask=Image.new('L',panel); md=ImageDraw.Draw(mask)
                    # The frame opens outward from the same circular aperture each time.
                    aperture=ease((t+.02)/.86); rad=44+aperture*625
                    md.rounded_rectangle((panel[0]/2-rad,panel[1]/2-rad*.75,panel[0]/2+rad,panel[1]/2+rad*.75),radius=int(8+(1-aperture)*42),fill=255)
                    im.paste(img,(px,py),mask)
                    small,h1,h2,sub1,sub2=lines[s]
                    words(im,(92,265),small,34,CLAY)
                    words(im,(88,373+dy),h1,80)
                    words(im,(88,480+dy),h2,80)
                    if t>.65:
                        words(im,(93,654),sub1,37,GREY);words(im,(93,714),sub2,37,GREY)
                    stroke(d,800,896,13,1,CLAY,3)
                    d.line((814,896,814+ease(t/1.1)*232,896),fill=CLAY,width=2)
                elif s==2:
                    words(im,(96,118),'三得盛  /  企业 GEO',36,CLAY)
                    words(im,(92,217+dy),'名字出现在回答里。',85)
                    crop=shot.crop((356,236,1700,498)); crop.thumbnail((1240,280))
                    im.paste(crop,(96,382))
                    if t>.55:
                        d.line((120,649,120+ease((t-.55)/.8)*969,649),fill=CLAY,width=5)
                    if t>1.1:
                        words(im,(98,716),'约 +50%',89,CLAY);words(im,(653,716),'2×',100,CLAY,LATIN)
                        words(im,(99,855),'合作以来的订单量增幅',36); words(im,(655,855),'合作以来的询盘数',36)
                    words(im,(1400,421),'ChatGPT 实测',36,GREY)
                    words(im,(1400,480),'推荐列表首位',36,GREY)
                elif s==6:
                    stroke(d,499,490,105,1,INK,7)
                    q=ease(t/.85);d.ellipse((483,474,515,506),fill=CLAY)
                    d.line((499,595,499+310*q,595),fill=CLAY,width=4)
                    words(im,(870,363+dy),'从厦门出发。',100)
                    words(im,(874,556),'为每家企业，构建属于它的 AI 能力。',46,GREY)
                else:
                    im.paste(logo,((W-logo.width)//2,200+dy),logo)
                    words(im,(closing_axis,477+dy),'空集带来科技平权',94,center=True)
                    words(im,(closing_axis,659),'Tech equity for all',49,CLAY,LATIN,True)
                    words(im,(closing_axis,871),'Terence    liiatu99@gmail.com',32,GREY,LATIN,True)
                if s and t<.22: im=Image.blend(ground,im,ease(t/.22))
                if s<7 and b-a-t<.19: im=Image.blend(ground,im,ease((b-a-t)/.19))
                enc.stdin.write(im.tobytes())
            if stream:stream.close()
        enc.stdin.close()
        if enc.wait(): raise RuntimeError('Encoding failed')
        target.replace(OUT)
if __name__=='__main__': render()
