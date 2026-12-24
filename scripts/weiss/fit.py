"""Fit conditional costs from choice sets, with the observed grip first."""

import json
import sys

import numpy as np
from scipy.optimize import minimize


def fit(groups):
    # One row per possible placement, one softmax per attack. In the
    # conditional likelihood both adjacent historical grips are fixed.
    x = np.vstack(groups)
    sizes = np.array([len(g) for g in groups])
    starts = np.cumsum(sizes) - sizes
    observed = x[starts].sum(axis=0)

    def objective(w):
        logits = -(x @ w)
        logits -= np.repeat(np.maximum.reduceat(logits, starts), sizes)
        mass = np.exp(logits)
        z = np.add.reduceat(mass, starts)
        loss = np.sum(np.log(z) - logits[starts])
        expected = (mass / np.repeat(z, sizes)) @ x
        return loss, observed - expected

    result = minimize(objective, np.zeros(x.shape[1]), jac=True, method="L-BFGS-B")
    if not result.success:
        raise RuntimeError(result.message)
    return result.x.tolist()


if __name__ == "__main__":
    by_key = json.load(sys.stdin)
    models = {
        key: fit([group for k, groups in by_key.items() if k != key for group in groups])
        for key in [*by_key, "all"]
    }
    json.dump(models, sys.stdout, allow_nan=False)
