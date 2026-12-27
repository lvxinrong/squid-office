"""Summarize independent hidden desktop runs and event-based seat timings."""
import json
import sys
from pathlib import Path
from statistics import median

root = Path(sys.argv[1])
def read(path):
    return [json.loads(s) for s in path.read_text().splitlines() if s.strip()]

def stats(xs):
    return [round(f(xs), 2) for f in (median, min, max)]

def rss(row, kind):
    return sum(p['rssKiB'] for p in row['processes'] if p['type'] == kind) / 1024

def metrics(path):
    lines = read(path)
    assert all(not (s.get("error") or s.get("browserError") or s.get("shown") or s.get("focus")) for s in lines)
    assert lines[-1].get("done") and not lines[-1]["visible"] and not lines[-1]["focused"]
    return lines

def perf(key):
    data = {}
    for series in ('base', 'candidate'):
        samples = [metrics(root/key/f'{series}-{n}'/'metrics.jsonl') for n in range(1, 6)]
        for idx,label in enumerate(('cold','warm')):
            loads = [next(s for s in run if s.get("label") == label) for run in samples]
            frames = [next(s for s in run if s.get("cycle") == idx) for run in samples]
            assert all(s['count']==0 and s['width']==1440 and s['height']==900 for s in loads)
            values = {k:stats([s[k] for s in loads]) for k in ['ready','presented','selected']}
            values['readback']=stats([sum(x['ms'] for x in s['readbacks']) for s in loads])
            values.update({k:stats([s[k] for s in frames]) for k in ['frames','p50','p95']})
            values['heapMiB']=stats([s['heap']/2**20 for s in frames])
            data[series+'-'+label]=values
    return data

def soak(name):
    lines = metrics(root/name/'base-1/metrics.jsonl')
    frames = [s for s in lines if 'cycle' in s]
    assert frames[-1]['elapsed']>=600000 and all(s['canvas']==1 for s in frames)
    assert sum('label' in s for s in lines)==6
    info = dict(samples=len(frames),duration=frames[-1]['elapsed'])
    for key,fn in [('heap',lambda r:r['heap']/2**20)]+[(k,lambda r,k=k:rss(r,k)) for k in ['Browser','Tab','GPU']]:
        values=[fn(r) for r in frames]
        info[key] = dict(all=stats(values),first6=stats(values[:6]),last6=stats(values[-6:]))
    for label,subset in [('initial',frames[:7]),('reload',frames[7:])]:
        info[label] = {k:stats([r[k] for r in subset]) for k in ['p50','p95']}
    return info

result = {'summaryOrder':['median','min','max']}
for key in ['perf','offscreen']:
    result[key]=perf(key)
for name in ['soak','active']:
    if (root/name/'status.jsonl').exists():
        result[name]=soak(name)
for name in ['repeat','repeat-final']:
    runs=read(root/name/'runs.jsonl')
    result[name]=dict(count=len(runs),issues=[s for s in runs if s['status']!=0 or s['signal'] or s['exceptions'] or s['error']])
events=read(root/'motion/after.jsonl')
assert events==read(root/'motion/before.jsonl') and len(events)==16
for first in ['A','B']:
    cases=[x['timeline'] for x in events if x['first']==first]
    result[first]={k:stats([case[k] for case in cases]) for k in cases[0]}
(root/'results.json').write_text(json.dumps(result,indent=2)+'\n')
for key,rec in result.items():
    if key in ['perf','offscreen']:
        for name,values in rec.items():
            print(key,name,values)
    else:
        print(key,rec)
