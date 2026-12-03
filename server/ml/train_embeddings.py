#!/usr/bin/env python3
"""
LSTM and KoBERT Embedding Model Training Script
GPU-accelerated training for department classification
"""

import os
import json
import argparse
import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import Dataset, DataLoader
from transformers import BertTokenizer, BertModel
from typing import List, Dict, Tuple
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder
from tqdm import tqdm
import logging

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)


class PetitionDataset(Dataset):
    """Dataset for petition text and department labels"""
    
    def __init__(self, texts: List[str], labels: List[int], tokenizer, max_length: int = 512):
        self.texts = texts
        self.labels = labels
        self.tokenizer = tokenizer
        self.max_length = max_length
    
    def __len__(self):
        return len(self.texts)
    
    def __getitem__(self, idx):
        text = self.texts[idx]
        label = self.labels[idx]
        
        encoding = self.tokenizer(
            text,
            max_length=self.max_length,
            padding='max_length',
            truncation=True,
            return_tensors='pt'
        )
        
        return {
            'input_ids': encoding['input_ids'].flatten(),
            'attention_mask': encoding['attention_mask'].flatten(),
            'label': torch.tensor(label, dtype=torch.long)
        }


class LSTMClassifier(nn.Module):
    """LSTM-based department classifier"""
    
    def __init__(self, vocab_size: int, embedding_dim: int, hidden_dim: int, 
                 num_classes: int, num_layers: int = 2, dropout: float = 0.3):
        super(LSTMClassifier, self).__init__()
        
        self.embedding = nn.Embedding(vocab_size, embedding_dim, padding_idx=0)
        self.lstm = nn.LSTM(
            embedding_dim, 
            hidden_dim, 
            num_layers=num_layers,
            batch_first=True,
            dropout=dropout if num_layers > 1 else 0,
            bidirectional=True
        )
        self.dropout = nn.Dropout(dropout)
        self.fc = nn.Linear(hidden_dim * 2, num_classes)
    
    def forward(self, input_ids, attention_mask=None):
        embedded = self.embedding(input_ids)
        lstm_out, (hidden, cell) = self.lstm(embedded)
        
        hidden = torch.cat((hidden[-2,:,:], hidden[-1,:,:]), dim=1)
        hidden = self.dropout(hidden)
        
        output = self.fc(hidden)
        return output


class KoBERTClassifier(nn.Module):
    """KoBERT-based department classifier"""
    
    def __init__(self, num_classes: int, dropout: float = 0.3):
        super(KoBERTClassifier, self).__init__()
        
        self.bert = BertModel.from_pretrained('monologg/kobert')
        self.dropout = nn.Dropout(dropout)
        self.fc = nn.Linear(self.bert.config.hidden_size, num_classes)
    
    def forward(self, input_ids, attention_mask):
        outputs = self.bert(
            input_ids=input_ids,
            attention_mask=attention_mask
        )
        
        pooled_output = outputs.pooler_output
        pooled_output = self.dropout(pooled_output)
        
        logits = self.fc(pooled_output)
        return logits


def load_training_data(data_path: str) -> Tuple[List[str], List[str]]:
    """Load training data from JSON file"""
    
    logger.info(f"Loading training data from {data_path}")
    
    with open(data_path, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    texts = []
    departments = []
    
    for item in data:
        if 'content' in item and 'department' in item:
            texts.append(item['content'])
            departments.append(item['department'])
        elif 'petitionContent' in item and 'department' in item:
            texts.append(item['petitionContent'])
            departments.append(item['department'])
    
    logger.info(f"Loaded {len(texts)} samples")
    return texts, departments


def train_lstm_model(
    train_loader: DataLoader,
    val_loader: DataLoader,
    vocab_size: int,
    num_classes: int,
    device: torch.device,
    epochs: int = 10,
    learning_rate: float = 0.001,
    embedding_dim: int = 256,
    hidden_dim: int = 256
) -> LSTMClassifier:
    """Train LSTM model"""
    
    logger.info("Training LSTM model...")
    print(f"PROGRESS:0:LSTM 모델 학습 시작")
    
    model = LSTMClassifier(
        vocab_size=vocab_size,
        embedding_dim=embedding_dim,
        hidden_dim=hidden_dim,
        num_classes=num_classes
    ).to(device)
    
    criterion = nn.CrossEntropyLoss()
    optimizer = optim.Adam(model.parameters(), lr=learning_rate)
    
    best_val_acc = 0.0
    
    for epoch in range(epochs):
        model.train()
        train_loss = 0.0
        train_correct = 0
        train_total = 0
        
        progress = int((epoch / epochs) * 90)
        print(f"PROGRESS:{progress}:에폭 {epoch+1}/{epochs} 학습 중...")
        
        progress_bar = tqdm(train_loader, desc=f'Epoch {epoch+1}/{epochs}')
        
        for batch in progress_bar:
            input_ids = batch['input_ids'].to(device)
            attention_mask = batch['attention_mask'].to(device)
            labels = batch['label'].to(device)
            
            optimizer.zero_grad()
            outputs = model(input_ids, attention_mask)
            loss = criterion(outputs, labels)
            
            loss.backward()
            optimizer.step()
            
            train_loss += loss.item()
            _, predicted = torch.max(outputs, 1)
            train_total += labels.size(0)
            train_correct += (predicted == labels).sum().item()
            
            progress_bar.set_postfix({
                'loss': f'{loss.item():.4f}',
                'acc': f'{100 * train_correct / train_total:.2f}%'
            })
        
        val_acc = evaluate_model(model, val_loader, device)
        
        logger.info(
            f'Epoch {epoch+1}: '
            f'Train Loss: {train_loss/len(train_loader):.4f}, '
            f'Train Acc: {100*train_correct/train_total:.2f}%, '
            f'Val Acc: {val_acc:.2f}%'
        )
        
        print(f"PROGRESS:{progress+5}:에폭 {epoch+1} 완료 - 정확도: {val_acc:.2f}%")
        
        if val_acc > best_val_acc:
            best_val_acc = val_acc
            torch.save(model.state_dict(), 'lstm_best.pth')
            logger.info(f'Saved best model with val_acc: {val_acc:.2f}%')
    
    print(f"PROGRESS:100:LSTM 모델 학습 완료 - 최고 정확도: {best_val_acc:.2f}%")
    return model


def train_kobert_model(
    train_loader: DataLoader,
    val_loader: DataLoader,
    num_classes: int,
    device: torch.device,
    epochs: int = 5,
    learning_rate: float = 2e-5
) -> KoBERTClassifier:
    """Train KoBERT model"""
    
    logger.info("Training KoBERT model...")
    print(f"PROGRESS:0:KoBERT 모델 학습 시작")
    
    model = KoBERTClassifier(num_classes=num_classes).to(device)
    
    criterion = nn.CrossEntropyLoss()
    optimizer = optim.AdamW(model.parameters(), lr=learning_rate)
    
    best_val_acc = 0.0
    
    for epoch in range(epochs):
        model.train()
        train_loss = 0.0
        train_correct = 0
        train_total = 0
        
        progress = int((epoch / epochs) * 90)
        print(f"PROGRESS:{progress}:에폭 {epoch+1}/{epochs} 학습 중...")
        
        progress_bar = tqdm(train_loader, desc=f'Epoch {epoch+1}/{epochs}')
        
        for batch in progress_bar:
            input_ids = batch['input_ids'].to(device)
            attention_mask = batch['attention_mask'].to(device)
            labels = batch['label'].to(device)
            
            optimizer.zero_grad()
            outputs = model(input_ids, attention_mask)
            loss = criterion(outputs, labels)
            
            loss.backward()
            optimizer.step()
            
            train_loss += loss.item()
            _, predicted = torch.max(outputs, 1)
            train_total += labels.size(0)
            train_correct += (predicted == labels).sum().item()
            
            progress_bar.set_postfix({
                'loss': f'{loss.item():.4f}',
                'acc': f'{100 * train_correct / train_total:.2f}%'
            })
        
        val_acc = evaluate_model(model, val_loader, device)
        
        logger.info(
            f'Epoch {epoch+1}: '
            f'Train Loss: {train_loss/len(train_loader):.4f}, '
            f'Train Acc: {100*train_correct/train_total:.2f}%, '
            f'Val Acc: {val_acc:.2f}%'
        )
        
        print(f"PROGRESS:{progress+5}:에폭 {epoch+1} 완료 - 정확도: {val_acc:.2f}%")
        
        if val_acc > best_val_acc:
            best_val_acc = val_acc
            torch.save(model.state_dict(), 'kobert_best.pth')
            logger.info(f'Saved best model with val_acc: {val_acc:.2f}%')
    
    print(f"PROGRESS:100:KoBERT 모델 학습 완료 - 최고 정확도: {best_val_acc:.2f}%")
    return model


def evaluate_model(model: nn.Module, data_loader: DataLoader, device: torch.device) -> float:
    """Evaluate model accuracy"""
    
    model.eval()
    correct = 0
    total = 0
    
    with torch.no_grad():
        for batch in data_loader:
            input_ids = batch['input_ids'].to(device)
            attention_mask = batch['attention_mask'].to(device)
            labels = batch['label'].to(device)
            
            outputs = model(input_ids, attention_mask)
            _, predicted = torch.max(outputs, 1)
            
            total += labels.size(0)
            correct += (predicted == labels).sum().item()
    
    accuracy = 100 * correct / total
    return accuracy


def main():
    parser = argparse.ArgumentParser(description='Train embedding models for department classification')
    parser.add_argument('--data', type=str, required=True, help='Path to training data JSON file')
    parser.add_argument('--model', type=str, choices=['lstm', 'kobert'], required=True, help='Model type to train')
    parser.add_argument('--epochs', type=int, default=10, help='Number of training epochs')
    parser.add_argument('--batch-size', type=int, default=16, help='Batch size')
    parser.add_argument('--lr', type=float, default=0.001, help='Learning rate')
    parser.add_argument('--gpu', action='store_true', help='Use GPU if available')
    parser.add_argument('--output', type=str, default='./models', help='Output directory for trained models')
    
    args = parser.parse_args()
    
    device = torch.device('cuda' if args.gpu and torch.cuda.is_available() else 'cpu')
    logger.info(f"Using device: {device}")
    
    if args.gpu and not torch.cuda.is_available():
        logger.warning("GPU requested but not available, using CPU instead")
    
    texts, departments = load_training_data(args.data)
    
    label_encoder = LabelEncoder()
    labels = label_encoder.fit_transform(departments)
    num_classes = len(label_encoder.classes_)
    
    logger.info(f"Number of classes: {num_classes}")
    logger.info(f"Classes: {label_encoder.classes_}")
    
    with open(os.path.join(args.output, 'label_encoder.json'), 'w', encoding='utf-8') as f:
        json.dump({
            'classes': label_encoder.classes_.tolist()
        }, f, ensure_ascii=False, indent=2)
    
    train_texts, val_texts, train_labels, val_labels = train_test_split(
        texts, labels, test_size=0.2, random_state=42, stratify=labels
    )
    
    if args.model == 'kobert':
        tokenizer = BertTokenizer.from_pretrained('monologg/kobert')
        vocab_size = tokenizer.vocab_size
    else:
        tokenizer = BertTokenizer.from_pretrained('bert-base-multilingual-cased')
        vocab_size = tokenizer.vocab_size
    
    train_dataset = PetitionDataset(train_texts, train_labels, tokenizer)
    val_dataset = PetitionDataset(val_texts, val_labels, tokenizer)
    
    train_loader = DataLoader(train_dataset, batch_size=args.batch_size, shuffle=True)
    val_loader = DataLoader(val_dataset, batch_size=args.batch_size)
    
    os.makedirs(args.output, exist_ok=True)
    
    if args.model == 'lstm':
        model = train_lstm_model(
            train_loader, val_loader, vocab_size, num_classes, 
            device, epochs=args.epochs, learning_rate=args.lr
        )
        torch.save(model.state_dict(), os.path.join(args.output, 'lstm_final.pth'))
        
    elif args.model == 'kobert':
        model = train_kobert_model(
            train_loader, val_loader, num_classes, 
            device, epochs=args.epochs, learning_rate=args.lr
        )
        torch.save(model.state_dict(), os.path.join(args.output, 'kobert_final.pth'))
    
    logger.info(f"Training complete! Models saved to {args.output}")


if __name__ == '__main__':
    main()
