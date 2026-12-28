#!/usr/bin/env python3
"""
Сколько образцов каждой буквы нужно для надёжной сверки (см. README, «Сколько образцов нужно»).

База собирается из двух амудим, проверяется третий; в базе оставляется не больше k образцов каждой буквы.
Считается: сколько верных букв подтверждено, сколько названо ошибкой (ложная тревога) и как часто буква
принята за другую — каждая буква предъявляется как «на этом месте ожидалась другая».

    python ktav_curve.py [папка my_ktav]
"""
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

import ktav_core as kc

KTAV = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent / "my_ktav"
idx = [r for r in json.loads((KTAV / "index.json").read_text(encoding="utf-8")) if r["accepted"]]
feats = {l + "/" + n: (v, la) for l, n, v, la in kc.load_samples(KTAV)}
S=[(r["letter"],r["amud"],)+feats[r["file"]] for r in idx if r["file"] in feats]
print("samples",len(S), Counter(a for _,a,_,_ in S))
cnt=Counter(l for l,_,_,_ in S); print(sorted(cnt.items(), key=lambda t:t[1]))
rng=random.Random(0)
def run(k, test_amud):
    by=defaultdict(list)
    for l,a,v,la in S:
        if a!=test_amud: by[l].append((l,v,la))
    train=[]
    for l,lst in by.items():
        rng.shuffle(lst); train+=lst[:k]
    db=kc.KtavDB.from_samples(train)
    ok=tot=0; miss=mt=0; wrong_true=0; caught=0
    for l,a,v,la in S:
        if a!=test_amud: continue
        prof=db.profile(v,la)
        r=db.check_profile(prof,l); tot+=1; ok+= r["verdict"]=="ok"; wrong_true+= r["verdict"]=="wrong"
        # написана l, а ожидалась каждая другая буква: не должно быть «ok»
        for exp in prof:
            if exp==l: continue
            r2=db.check_profile(prof,exp); mt+=1; miss+= r2["verdict"]=="ok"; caught+= r2["verdict"]=="wrong"
    return ok/tot, wrong_true/tot, miss/mt, caught/mt, tot
for k in (1,2,3,5,8,12,20,30,50,80,10**6):
    res=[run(k,a) for a in (124,125,126) for _ in range(2)]
    m=np.mean([r[:4] for r in res],axis=0)
    print(f"k={k:>7}: верная буква подтверждена {100*m[0]:.2f}%  ложная тревога {100*m[1]:.3f}%  чужая принята {100*m[2]:.4f}%  чужая поймана {100*m[3]:.2f}%")
print("--- какие чужие приняты (вся база, проверка на амуде вне базы)")
pairs=Counter(); un=Counter()
for ta in (124,125,126):
    db=kc.KtavDB.from_samples([(l,v,la) for l,a,v,la in S if a!=ta]); c=db.counts()
    for l,a,v,la in S:
        if a!=ta: continue
        prof=db.profile(v,la)
        if db.check_profile(prof,l)["verdict"]!="ok": un[l]+=1
        for exp in prof:
            if exp!=l and db.check_profile(prof,exp)["verdict"]=="ok": pairs[(l,exp,c.get(exp,0)>=20 and c.get(l,0)>=20)]+=1
print("написана X, принята за Y (обе ≥20 образцов?):",pairs.most_common(20))
print("верная не подтверждена:",un.most_common())
