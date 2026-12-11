#!/usr/bin/env bash
# Genera los datos del pueblo completo (2,4 × 2,4 km) en public/data a partir de data/raw_full.
# Uso: tools/fetch_data_full.sh  &&  tools/build_full.sh
set -e
cd "$(dirname "$0")/.."
export PS_RAW=data/raw_full PS_OUT=${PS_OUT:-public/data} PS_X0=759500 PS_Y0=4133550 PS_N=6
python3 tools/build_town.py
python3 tools/clean_ortho.py
python3 tools/detect_trees.py
python3 tools/classify_roofs.py
python3 tools/lidar.py
python3 tools/canopy.py
python3 tools/build_far.py
