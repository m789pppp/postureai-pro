# Held-out check on MMD-MSD marked photos (dots removed first): shipped Side check vs the physio markers.
# usage: python3 evalm.py <marked.jpg> <id> <photoNo>  -> appends to res_<photoNo>.jsonl
import sys,json,subprocess,os,numpy as np
sys.path.insert(0,'/home/claude/mlwork/p6'); sys.path.insert(0,'/home/claude/mlwork')
from inpaint import clean
from markers import cva
src,pid,ph=sys.argv[1],int(sys.argv[2]),sys.argv[3]
tmp=f'/tmp/clean_{pid}_{ph}.jpg'
phys=clean(src,tmp)
o=subprocess.run(['python3','-I','/home/claude/mlwork/p6/eval6.py',tmp,str(pid),'scratch'],capture_output=True,text=True).stdout.strip().splitlines()[-1]
r=json.loads(o); os.remove(tmp)
if os.path.exists('/home/claude/mlwork/p6/out_scratch.jsonl'): os.remove('/home/claude/mlwork/p6/out_scratch.jsonl')
c=json.load(open('/tmp/case.json')); j=json.loads(subprocess.check_output(['node','/home/claude/mlwork/v2/parity_real.mjs']))
pt=np.array(phys['tragus']); pc=np.array(phys['c7'])
at=np.array([c['auto']['tragus']['x'],c['auto']['tragus']['y']]); ac=np.array([c['auto']['c7']['x'],c['auto']['c7']['y']])
nt=np.array([j['tragus']['x'],j['tragus']['y']]); nc=np.array([j['c7']['x'],j['c7']['y']])
if not j['ok']: nt,nc=at,ac
neck=np.linalg.norm(pt-pc)
out=dict(id=pid,photo=ph,cva_ref=cva(pt,pc),cva_auto=cva(at,ac),cva_new=cva(nt,nc),refine_ok=j['ok'],ok_view=r.get('ok_view'),
         cva_physTr_newC7=cva(pt,nc),cva_newTr_physC7=cva(nt,pc),
         err_tr=float(np.linalg.norm(nt-pt)/neck),err_c7=float(np.linalg.norm(nc-pc)/neck),
         err_tr_auto=float(np.linalg.norm(at-pt)/neck),err_c7_auto=float(np.linalg.norm(ac-pc)/neck),
         tr_dx=float((nt-pt)[0]*-r['facing']/neck), n_dots=phys['n'])
open(f'/home/claude/mlwork/p6/res_{ph}.jsonl','a').write(json.dumps(out)+"\n")
print(pid,ph,{k:(round(v,2) if isinstance(v,float) else v) for k,v in out.items() if k not in('id','photo')})
