import json,numpy as np,sys
def icc(a,b):
    Y=np.c_[a,b]; n=len(a); k=2; gm=Y.mean()
    msr=k*((Y.mean(1)-gm)**2).sum()/(n-1); msc=n*((Y.mean(0)-gm)**2).sum()
    mse=((Y-Y.mean(1,keepdims=True)-Y.mean(0,keepdims=True)+gm)**2).sum()/(n-1)
    return (msr-mse)/(msr+mse+2*(msc-mse)/n)
def rep(name,pred,ref):
    d=pred-ref; n=len(d)
    lo,hi=np.percentile([icc(ref[i],pred[i]) for i in [np.random.default_rng(s).integers(0,n,n) for s in range(2000)]],[2.5,97.5])
    print(f"{name:34s} n={n:2d} MAE {abs(d).mean():5.2f} bias {d.mean():+5.2f} LoA ±{1.96*d.std(ddof=1):4.1f} ICC {icc(ref,pred):.2f} [{lo:.2f}-{hi:.2f}] ≤5° {(abs(d)<=5).sum()}/{n}")
for ph in sys.argv[1:]:
    R=[json.loads(l) for l in open(f'res_{ph}.jsonl')]
    ref=np.array([r['cva_ref'] for r in R])
    print(f"== photo {ph}")
    rep('plain auto guess',np.array([r['cva_auto'] for r in R]),ref)
    rep('shipped Side check (auto+refine)',np.array([r['cva_new'] for r in R]),ref)
    rep('our C7 + physio ear',np.array([r['cva_physTr_newC7'] for r in R]),ref)
    rep('physio C7 + our ear',np.array([r['cva_newTr_physC7'] for r in R]),ref)
    et=np.array([r['err_tr'] for r in R]); ec=np.array([r['err_c7'] for r in R])
    print(f"  point error (share of ear-to-C7 length): C7 median {np.median(ec):.2f} max {ec.max():.2f}; ear median {np.median(et):.2f}, ear >0.2: {[r['id'] for r in R if r['err_tr']>0.2]}")
