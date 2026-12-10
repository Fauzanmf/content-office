"""Score + foley -> out/mix.wav, all read from events.json (one timeline for picture and sound).
No samples, no downloads: hi-fi layer (electric piano, bass, brush kit) and pixel layer (square waves = the mascot)
are synthesized with numpy. 120 bpm, bar = 2 s."""
import sys, os, json, numpy as np, soundfile as sf
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get('LIB') or os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, ROOT)
from core.audio.sfx import SR, bp, lp, hp, noise, add, limit, whoosh, click as sclick, pop as spop, ding, thump
EVJ = json.load(open(os.path.join(HERE, 'events.json'))); E = EVJ['ev']; DUR = EVJ['dur']
NS = int((DUR + 1.5) * SR)
B = .5
def tt(d): return np.arange(int(round(d * SR))) / SR
def hz(m): return 440.0 * 2 ** ((m - 69) / 12)
def all_(tp): return [e for e in E if e['type'] == tp]
def sec(i): return next(e['t'] for e in E if e['type'] == 'sec' and e['id'] == i)

def pulse(f, d, duty=.25, vol=1., att=.003, rel=.05, slide=None):
    t = tt(d); fr = np.full(len(t), float(f)) if slide is None else f * (slide ** (t / d))
    ph = np.cumsum(fr) / SR; x = np.zeros(len(t))
    for k in range(1, 20):
        m = (fr * k) < 16000
        x += m * (np.sin(np.pi * k * duty) / k) * np.cos(2 * np.pi * k * (ph - duty / 2))
    e = np.minimum(1, t / att) * np.clip(np.minimum(1, (d - t) / rel), 0, 1)
    return (x * e * vol * .5).astype(np.float32)
def ep(f, d, v=.4):
    t = tt(d); idx = 1.1 * np.exp(-t / .22) + .15
    y = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t)) + .12 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t / .07)
    e = (1 - np.exp(-t / .004)) * np.exp(-t / (.55 + d * .25)) * np.clip(np.minimum(1, (d - t) / .08), 0, 1)
    return (y * e * v * .5).astype(np.float32)
def pad(f, d, v=.3):
    t = tt(d); y = sum(np.sin(2 * np.pi * f * k * t + k) / k for k in (1, 2, 3)) * (1 + .15 * np.sin(2 * np.pi * 4.5 * t))
    e = np.minimum(1, t / .6) * np.clip(np.minimum(1, (d - t) / .8), 0, 1)
    return (y * e * v * .4).astype(np.float32)
def bass(f, d, v=.6):
    t = tt(d); y = np.sin(2 * np.pi * f * t) + .4 * np.sin(4 * np.pi * f * t) + .18 * np.sin(6 * np.pi * f * t)
    e = np.minimum(1, t / .004) * np.exp(-t / .32) * np.clip(np.minimum(1, (d - t) / .03), 0, 1)
    return (y * e * v * .5).astype(np.float32)
def kick(v=.8):
    t = tt(.3); f = 45 + 95 * np.exp(-t / .03)
    return (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / .1) * v).astype(np.float32)
def brush(v=.5):
    n = bp(noise(.2), 1500, 7500); return (n * np.exp(-tt(.2)[:len(n)] / .08) * v * .9).astype(np.float32)
def hat(v=.3):
    n = hp(noise(.08), 6500); return (n * np.exp(-tt(.08)[:len(n)] / .02) * v * .8).astype(np.float32)
def tick(v=.5, f=2600):
    t = tt(.05); return (np.sin(2 * np.pi * f * t) * np.exp(-t / .008) * v).astype(np.float32)

music = np.zeros((NS, 2), np.float32)
PROG = [(48, [60, 64, 67, 71]), (45, [57, 60, 64, 67]), (41, [53, 57, 60, 64]), (43, [55, 59, 62, 64])]
def groove(t0, t1, drums=True, bass_on=True, ep_on=True, hats=True, vel=1.0):
    n = int(np.ceil(t0 / (4 * B) - 1e-6))
    while n * 4 * B < t1 - 1e-6:
        tb = n * 4 * B; root, ch = PROG[n % 4]
        for q in range(4):
            t = tb + q * B
            if t < t0 - 1e-6 or t >= t1: continue
            if drums:
                if q in (0, 2): add(music, kick(.85 * vel), t, 1, 0)
                if q == 2: add(music, kick(.5 * vel), t + B * .5, 1, 0)
                if q in (1, 3): add(music, brush(.6 * vel), t, 1, .1)
            if hats: add(music, hat(.34 * vel), t, 1, .25); add(music, hat(.2 * vel), t + B / 2, 1, .25)
            if bass_on:
                add(music, bass(hz(root + 12), .26, .75 * vel), t, 1, 0)
                add(music, bass(hz(root + 12 + (7 if q == 3 else 0)), .2, .5 * vel), t + B / 2, 1, 0)
            if ep_on:
                if q == 0:
                    for k, m in enumerate(ch): add(music, ep(hz(m + 12), 1.8, .34 * vel), t + k * .012, 1, -.15 + k * .08)
                elif q in (1, 3):
                    for m in ch[1:]: add(music, ep(hz(m + 12), .2, .26 * vel), t + B / 2, 1, -.1)
        n += 1

s01, s03, s04, s_end = sec('s01'), sec('s03'), sec('s04'), sec('end')
groove(0, s01 - 2.0, drums=False, hats=False, vel=.55)
for k, m in enumerate([72, 76, 79, 83, 84]): add(music, pulse(hz(m), .1, .25, .3), s01 - 2.0 + k * .12, 1, .15)
groove(s01 - 2.0, s01, hats=False, vel=.6)
groove(s01, 24.0)
groove(25.0, 41.0)
groove(41.0, 43.0, drums=False, hats=False, vel=.7)
for k, tm in enumerate([42.25, 42.5, 42.75]): add(music, brush(.3 + .15 * k), tm, 1, .1)
groove(43.0, s03 - .5)
for m in (60, 64, 67, 72): add(music, ep(hz(m + 12), 1.2, .3), 51.5, 1, 0)
groove(s03, s04)
LINE = [79, 76, 74, 76, 79, 81, 79, 76]
for i, t in enumerate(np.arange(s03 + 2.0, s04 - 1.0, B * 2)): add(music, pulse(hz(LINE[i % 8] + 12), .22, .25, .22), t, 1, .35)
for n in range(int((s_end - s04) / 2)):
    tb = s04 + n * 2; root, ch = PROG[n % 4]
    for m in ch[:3]: add(music, pad(hz(m), 2.2, .32), tb, 1, 0)
    add(music, bass(hz(root + 12), 1.8, .5), tb, 1, 0)
    for k in range(8): add(music, pulse(hz(ch[k % 4] + 24), .12, .125, .13), tb + k * B / 2, 1, .3)
for m in [60, 64, 67, 71]: add(music, pad(hz(m), 6.6, .3), s_end, 1, 0)
add(music, bass(hz(48), 5.0, .5), s_end, 1, 0)
for m in [60, 67, 72]: add(music, pad(hz(m), 4.4, .22), 83.6, 1, 0)
tn = np.arange(NS) / SR; gain = np.ones(NS)
for e in all_('silence'):
    a, b = e['t'], e['t'] + e['d']
    gain *= 1 - np.clip(np.minimum((tn - a) / .08, (b - tn) / .08), 0, 1) * ((tn >= a) & (tn < b))
music *= gain[:, None]

fx = np.zeros((NS, 2), np.float32)
amb = lp(noise(DUR + 1.5), 380) * .012; fx[:len(amb), 0] += amb[:NS]; fx[:len(amb), 1] += np.roll(amb, 900)[:NS]
CH = [72, 76, 79, 84]
for e in E:
    t0, tp = e['t'], e['type']
    if tp == 'click': add(fx, sclick(1.1, .8), t0, .5, .1)
    elif tp == 'whoosh': add(fx, whoosh(.5, .3 if e.get('soft') else .6), t0 - .1, .6, 0)
    elif tp == 'perm': add(fx, tick(.4, 3000), t0, 1, .2); add(fx, pulse(hz(CH[e['i']] + 12), .14, .25, .3), t0 + .02, 1, .3)
    elif tp == 'chime':
        add(fx, ding(1.0), t0, .7, 0)
        for k, m in enumerate([72, 76, 79, 84, 88]): add(fx, pulse(hz(m), .12, .25, .22), t0 + k * .06, 1, (k - 2) * .15)
    elif tp == 'pop': add(fx, spop(.7), t0, .6, 0)
    elif tp == 'notify':
        g = .5 if e.get('soft') else .8
        add(fx, pulse(hz(88), .1, .25, .25 * g), t0, 1, .2); add(fx, pulse(hz(95), .16, .25, .25 * g), t0 + .1, 1, .2); add(fx, spop(.5), t0, .5 * g, 0)
    elif tp == 'tick': add(fx, tick(.22, 3200), t0, 1, -.2)
    elif tp == 'count': add(fx, tick(.14, 3800), t0, 1, .1)
    elif tp == 'drop': add(fx, whoosh(.5, .3), t0 - .05, .35, .3)
    elif tp == 'jump': add(fx, pulse(330, min(.16, e.get('d', .3) * .4), .25, .18, slide=2.4), t0, 1, .1)
    elif tp == 'land': add(fx, pulse(110, .06, .5, .22 * e.get('v', .6)), t0, 1, 0)
    elif tp == 'sleep':
        for k, m in enumerate([72, 70, 67, 64, 60]): add(fx, pulse(hz(m), .22, .25, .14), t0 + k * .22, 1, .1)
    elif tp == 'darkon': add(fx, thump(.7, 60), t0, .6, 0)

music = music / (np.abs(music).max() + 1e-9) * .5
fx = fx / (np.abs(fx).max() + 1e-9) * .42
mix = music * .9 + fx * 1.4
fade = np.ones(NS); fo = int(1.2 * SR); end = int(DUR * SR); fade[end - fo:end] = np.linspace(1, 0, fo); fade[end:] = 0
mix = limit(mix * fade[:, None], .95)
os.makedirs(os.path.join(HERE, 'out'), exist_ok=True)
sf.write(os.path.join(HERE, 'out', 'mix.wav'), mix[:int((DUR + .1) * SR)], SR)
print('mix.wav', round(DUR, 2), 's')
