# Does Side check see each person's change from photo 5 (uncorrected sitting) to photo 6 (corrected)?
# Photo 5 values are the 10-fold predictions from train.py (cv_A1_S300.npy), so no person is scored by a model that saw them.
import numpy as np,pickle,json,sys
sys.path.insert(0,'/home/claude/mlwork'); from markers import cva
P=np.load('/home/claude/mlwork/v2/cv_A1_S300.npy'); D=pickle.load(open('/home/claude/mlwork/v2/data.pkl','rb'))
t5={}; r5={}
for d,p in zip(D,P):
    i=int(d['file'].split('.')[0]); t5[i]=cva(p[:2],p[2:]); r5[i]=d['cva_ref']
R={r['id']:r for r in map(json.loads,open('res_6.jsonl'))}
ids=[i for i in R if i in t5]
dr=np.array([R[i]['cva_ref']-r5[i] for i in ids]); dt=np.array([R[i]['cva_new']-t5[i] for i in ids])
print('n',len(ids),'r=%.2f'%np.corrcoef(dr,dt)[0,1],'MAE of change %.1f'%abs(dt-dr).mean())
big=[i for i,x in zip(ids,dr) if abs(x)>=5]
print('real change >=5 deg:',len(big),'direction right:',sum(np.sign(R[i]['cva_new']-t5[i])==np.sign(R[i]['cva_ref']-r5[i]) for i in big))
