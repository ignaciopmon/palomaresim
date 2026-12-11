#!/usr/bin/env bash
# Genera los datos de TODO el término municipal (6,4 km de lado, 16×16 teselas) en public/data.
# Uso: tools/fetch_muni.sh && tools/build_muni.sh
set -e
cd "$(dirname "$0")/.."
export PS_RAW=data/raw_muni PS_OUT=${PS_OUT:-public/data} PS_X0=757500 PS_Y0=4131550 PS_N=16
python3 tools/build_town.py
python3 tools/clean_ortho.py
python3 tools/detect_trees.py
python3 tools/classify_roofs.py
python3 tools/lidar.py
python3 tools/canopy.py
python3 tools/ground_materials.py && python3 tools/ground_classes.py   # suelo modelado (clases, marcas viales, aceras)
