#!/bin/bash

# GPU Training Script for LSTM and KoBERT Models

set -e

DATA_FILE=${1:-"/data/training_data.json"}
MODEL_TYPE=${2:-"kobert"}
EPOCHS=${3:-10}
BATCH_SIZE=${4:-16}
LEARNING_RATE=${5:-0.001}
OUTPUT_DIR=${6:-"/models"}

echo "======================================"
echo "AI-RAR Model Training"
echo "======================================"
echo "Data file: $DATA_FILE"
echo "Model type: $MODEL_TYPE"
echo "Epochs: $EPOCHS"
echo "Batch size: $BATCH_SIZE"
echo "Learning rate: $LEARNING_RATE"
echo "Output directory: $OUTPUT_DIR"
echo "======================================"

if [ ! -f "$DATA_FILE" ]; then
    echo "Error: Training data file not found: $DATA_FILE"
    exit 1
fi

mkdir -p "$OUTPUT_DIR"

if command -v nvidia-smi &> /dev/null; then
    echo "GPU detected:"
    nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv
    GPU_FLAG="--gpu"
else
    echo "No GPU detected, using CPU"
    GPU_FLAG=""
fi

python3 train_embeddings.py \
    --data "$DATA_FILE" \
    --model "$MODEL_TYPE" \
    --epochs "$EPOCHS" \
    --batch-size "$BATCH_SIZE" \
    --lr "$LEARNING_RATE" \
    --output "$OUTPUT_DIR" \
    $GPU_FLAG

echo "======================================"
echo "Training complete!"
echo "Models saved to: $OUTPUT_DIR"
echo "======================================"
