import numpy as np, sys
sys.argv=['x']; exec(open('train.py').read().split("if __name__")[0])
# fresh fold split (seed 1) so the alpha pick and the reported numbers are not the same split
for seed, grid in [(0, [(1, 30), (1, 100)]), (1, [(1, 100), (1, 300), (1, 1000)])]:
    r2 = np.random.default_rng(seed + 10); folds = np.arange(n) % 10; r2.shuffle(folds)
    for aA, aS in grid:
        P = np.zeros((n, 4))
        for f in range(10):
            tr_idx = np.where(folds != f)[0]
            A = fitA(tr_idx, aA); SC = fitS('c7', tr_idx, aS); ST = fitS('tr', tr_idx, aS)
            for i in np.where(folds == f)[0]:
                t, c = run(D[i], A, SC, ST); P[i] = np.r_[t, c]
        stats(f'seed{seed} A{aA} S{aS}', np.array([cva(p[:2], p[2:]) for p in P]), ref)
        np.save(f'cv_seed{seed}_A{aA}_S{aS}.npy', P)
