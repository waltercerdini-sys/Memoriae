"""
Base pop contemporanea per il video di MEMORIAE (20 s, pianoforte vero, composizione originale).
Giro ripetuto Gmaj7 – A6 – F#m7 – Bm7 (poi Gmaj7 – A6 – Gm6 – Dmaj7), 96 bpm, 8 battute.
Melodia stretta (si–si bemolle, meno di un'ottava), che entra dopo il tempo forte e si ripete: un «gancio»,
non un'aria. Accompagnamento con anticipi e colpi spostati, suono caldo e un po' ovattato.
"""
import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, butter, sosfilt

import sys
VERSIONE = sys.argv[1] if len(sys.argv) > 1 else 'video'   # video (20 s) | spot (10 s) | spot-voce (10 s, melodia sotto la voce)
SR = 44100
DUR = 20.0 if VERSIONE == 'video' else 10.0
N = int(SR * DUR)
ns = {}
exec(open('/home/claude/video/musica3.py').read().split('# Accordi:')[0], ns)
campione = ns['campione']

BPM = 96
BEAT = 60 / BPM
out = np.zeros((N, 2))
rng = np.random.default_rng(3)


def suona(m, start_beat, durata_beat, vel, pedale=0.0):
    # Un filo di «umano»: attacchi appena irregolari e intensità che varia poco.
    start_beat += rng.normal(0, 0.012)
    vel *= 1 + rng.normal(0, 0.05)
    s = campione(m)
    i = max(0, int(start_beat * BEAT * SR))
    tenuta = durata_beat * BEAT + pedale
    n = min(len(s), int((tenuta + 0.3) * SR), N - i)
    if n <= 0:
        return
    x = s[:n].copy()
    k = int(tenuta * SR)
    if k < n:
        x[k:] *= np.linspace(1, 0, n - k)[:, None] ** 2
    out[i:i + n] += vel * x


GMAJ7 = (43, [59, 62, 66, 69])
A6 = (45, [61, 64, 66, 69])
FSM7 = (42, [61, 64, 66, 69])
BM7 = (47, [57, 62, 66, 69])
GM6 = (43, [58, 62, 64, 67])
DMAJ7 = (38, [61, 62, 66, 69])
giro = [GMAJ7, A6, FSM7, BM7, GMAJ7, A6, GM6, DMAJ7] if VERSIONE == 'video' else [GMAJ7, A6, GM6, DMAJ7]

for b, (basso, note) in enumerate(giro):
    t0 = b * 4
    ultima = b == len(giro) - 1
    prossimo = giro[b + 1][0] if not ultima else None
    # Mano sinistra: basso sull'uno, la quinta sul «e» del due, anticipo dell'accordo dopo sul «e» del quattro.
    suona(basso, t0, 1.5, 0.5, 0.1)
    if not ultima:
        suona(basso + 7, t0 + 1.5, 1.5, 0.28, 0.05)
        suona(prossimo, t0 + 3.5, 0.5, 0.42, 0.0)
    else:
        suona(basso + 12, t0 + 1, 3, 0.3, 0.6)
    # Mano destra: accordo a colpi spostati (uno, «e» del due, quattro), corto e morbido.
    if not ultima:
        for tb, dur, v in ((0, 1.0, 0.2), (1.5, 0.75, 0.17), (3, 0.5, 0.14)):
            for j, m in enumerate(note):
                suona(m, t0 + tb + j * 0.01, dur, v, 0.05)
    else:
        for j, m in enumerate(note):
            suona(m, t0 + j * 0.12, 4 - j * 0.12, 0.2, 0.8)

# Il gancio: entra sul «e» dell'uno, gira su tre note e si posa.
G1 = [(0.5, 78, .5), (1, 81, .5), (1.5, 78, 1), (2.5, 76, .5), (3, 74, .75)]          # fa# la fa# mi re
G2 = [(0.5, 76, .5), (1, 78, .5), (1.5, 76, 1), (2.5, 73, .5), (3, 71, .75)]          # mi fa# mi do# si
G4 = [(0.5, 76, .5), (1, 78, .5), (1.5, 81, 1.5), (3, 78, 1)]                         # mi fa# la… fa#
G7 = [(0.5, 79, .5), (1, 82, .5), (1.5, 81, 1), (2.5, 79, .5), (3, 76, .75)]          # sol si♭ la sol mi
G8 = [(0.5, 78, .5), (1, 76, .5), (1.5, 74, 2.5)]                                     # fa# mi re
frasi = [G1, G2, G1, G4, G1, G2, G7, G8] if VERSIONE == 'video' else [G1, G2, G7, G8]
for b, fr in enumerate(frasi):
    for t, m, d in fr:
        f = 0.4 if VERSIONE == 'spot-voce' else 1.0  # sotto la voce dello speaker la melodia resta un'ombra
        suona(m, b * 4 + t, d, f * (0.5 if d < 1.5 else 0.56), 0.12 if d < 1.5 else 0.5)

TT = np.arange(N) / SR


def ir(seme):
    r = np.random.default_rng(seme)
    t = np.arange(int(SR * 1.4)) / SR
    return r.standard_normal(len(t)) * np.exp(-t * 4) * 0.012


st = np.stack([out[:, 0] + 0.45 * fftconvolve(out[:, 0], ir(1))[:N], out[:, 1] + 0.45 * fftconvolve(out[:, 1], ir(2))[:N]], axis=1)
# Suono caldo e un po' ovattato, come un pianoforte registrato in casa.
st = sosfilt(butter(2, 5200, btype='low', fs=SR, output='sos'), st, axis=0)
st = np.tanh(1.6 * st / np.max(np.abs(st))) / np.tanh(1.6)
st += 0.002 * sosfilt(butter(2, 4000, btype='low', fs=SR, output='sos'), np.random.default_rng(9).standard_normal((N, 2)), axis=0)
st *= (np.minimum(1, TT / 0.15) * np.clip((DUR - TT) / 1.4, 0, 1))[:, None]
st /= np.max(np.abs(st)) / 0.89
wavfile.write('/home/claude/video/musica5-pop' + ('' if VERSIONE == 'video' else '-' + VERSIONE) + '.wav', SR, (st * 32767).astype(np.int16))
print('ok')
