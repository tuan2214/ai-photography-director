#!/usr/bin/env python3
"""
Layer 6 — CLIP Lighting Clustering & Lightweight ONNX Aesthetic Scorer (Spec v0.4 §7.2).

Designed to run on Google Colab (free T4 GPU) after collecting Blind Test pairs in the web app.
Subcommands:
  cluster  Extract CLIP embeddings and group lighting styles with KMeans for human labeling.
  train    Train a lightweight MLP scorer on exported `blind-test-layer6-*.json` train/test split.
  export   Export the trained MLP checkpoint to ONNX (`scorer.onnx`) for `src/layer6/onnxScorerAdapter.js`.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

FEATURE_KEYS = ("horizon", "lighting", "framing", "headroom", "jointCut", "face")


def extract_feature_vector(shot: dict | None) -> list[float]:
    scores = (shot or {}).get("evaluation", {}).get("scores") or {}
    return [float(scores.get(k, 1.0)) for k in FEATURE_KEYS]


def cmd_cluster(args: argparse.Namespace) -> None:
    import numpy as np
    import torch
    from PIL import Image
    from sklearn.cluster import KMeans
    import open_clip  # type: ignore

    image_dir = Path(args.images)
    paths = sorted(p for p in image_dir.rglob("*") if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"})
    if not paths:
        raise SystemExit(f"No images found in {image_dir}")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained="openai")
    model = model.to(device).eval()

    embeddings = []
    with torch.no_grad():
        for p in paths:
            img = preprocess(Image.open(p).convert("RGB")).unsqueeze(0).to(device)
            emb = model.encode_image(img)
            emb = emb / emb.norm(dim=-1, keepdim=True)
            embeddings.append(emb.cpu().numpy()[0])

    matrix = np.vstack(embeddings)
    k = min(args.clusters, len(paths))
    labels = KMeans(n_clusters=k, random_state=42, n_init="auto").fit_predict(matrix)

    clusters: dict[str, list[str]] = {f"cluster_{i}": [] for i in range(k)}
    for p, lbl in zip(paths, labels):
        clusters[f"cluster_{lbl}"].append(str(p))

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(clusters, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved {k} lighting clusters for {len(paths)} images -> {out_path}")


def cmd_train(args: argparse.Namespace) -> None:
    import torch
    import torch.nn as nn

    dataset = json.loads(Path(args.dataset).read_text(encoding="utf-8"))
    x_train, y_train = [], []
    x_test, y_test = [], []

    def add_pairs(pairs: list[dict], xs: list, ys: list) -> None:
        for pair in pairs:
            winner = (pair.get("rating") or {}).get("winnerVariant")
            if winner not in ("guided", "baseline"):
                continue
            xs.append(extract_feature_vector(pair.get("guided")))
            ys.append([1.0 if winner == "guided" else 0.0])
            xs.append(extract_feature_vector(pair.get("baseline")))
            ys.append([1.0 if winner == "baseline" else 0.0])

    add_pairs(dataset.get("train", []), x_train, y_train)
    add_pairs(dataset.get("test", []), x_test, y_test)
    if not x_train:
        raise SystemExit("Dataset has no rated training pairs yet. Complete Blind Test pairs first.")

    model = nn.Sequential(
        nn.Linear(len(FEATURE_KEYS), 16),
        nn.ReLU(),
        nn.Linear(16, 1),
        nn.Sigmoid(),
    )
    opt = torch.optim.Adam(model.parameters(), lr=1e-2)
    loss_fn = nn.BCELoss()

    xt = torch.tensor(x_train, dtype=torch.float32)
    yt = torch.tensor(y_train, dtype=torch.float32)

    for epoch in range(args.epochs):
        opt.zero_grad()
        pred = model(xt)
        loss = loss_fn(pred, yt)
        loss.backward()
        opt.step()
        if (epoch + 1) % 25 == 0 or epoch == args.epochs - 1:
            print(f"Epoch {epoch + 1}/{args.epochs} — loss={loss.item():.4f}")

    if x_test:
        with torch.no_grad():
            xv = torch.tensor(x_test, dtype=torch.float32)
            yv = torch.tensor(y_test, dtype=torch.float32)
            val_loss = loss_fn(model(xv), yv).item()
            acc = ((model(xv) >= 0.5).float() == yv).float().mean().item()
            print(f"Test split — loss={val_loss:.4f}, acc={acc * 100:.1f}%")

    ckpt = Path(args.checkpoint)
    ckpt.parent.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), ckpt)
    print(f"Saved checkpoint -> {ckpt}")


def cmd_export(args: argparse.Namespace) -> None:
    import torch
    import torch.nn as nn

    model = nn.Sequential(
        nn.Linear(len(FEATURE_KEYS), 16),
        nn.ReLU(),
        nn.Linear(16, 1),
        nn.Sigmoid(),
    )
    model.load_state_dict(torch.load(args.checkpoint, map_location="cpu"))
    model.eval()

    dummy = torch.ones((1, len(FEATURE_KEYS)), dtype=torch.float32)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        dummy,
        str(out),
        input_names=["factors"],
        output_names=["score"],
        dynamic_axes={"factors": {0: "batch"}, "score": {0: "batch"}},
        opset_version=17,
    )
    print(f"Exported ONNX scorer -> {out}")


def main() -> int:
    parser = argparse.ArgumentParser(description="CLIP lighting clustering & ONNX scorer pipeline (Spec §7.2).")
    sub = parser.add_subparsers(dest="command", required=True)

    p_cluster = sub.add_parser("cluster", help="Cluster lighting styles using CLIP + KMeans.")
    p_cluster.add_argument("--images", required=True, help="Directory of photos.")
    p_cluster.add_argument("--clusters", type=int, default=12, help="Number of lighting clusters.")
    p_cluster.add_argument("--out", default="training/lighting_clusters.json")
    p_cluster.set_defaults(func=cmd_cluster)

    p_train = sub.add_parser("train", help="Train lightweight MLP scorer on Blind Test JSON.")
    p_train.add_argument("--dataset", required=True, help="Exported blind-test-layer6-*.json path.")
    p_train.add_argument("--epochs", type=int, default=150)
    p_train.add_argument("--checkpoint", default="training/scorer_mlp.pt")
    p_train.set_defaults(func=cmd_train)

    p_export = sub.add_parser("export", help="Export trained MLP checkpoint to ONNX.")
    p_export.add_argument("--checkpoint", default="training/scorer_mlp.pt")
    p_export.add_argument("--out", default="public/models/scorer.onnx")
    p_export.set_defaults(func=cmd_export)

    args = parser.parse_args()
    args.func(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
