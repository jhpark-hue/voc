import { Request, Response } from 'express';
import { vectorStore, reloadPetitionData } from './vector-store';
import { localLLM } from './local-llm';

// API endpoint to get vector store statistics
export async function getVectorStoreStats(req: Request, res: Response) {
  try {
    const count = vectorStore.getVectorCount();
    
    res.json({
      success: true,
      data: {
        collection_name: 'korean_petitions_memory',
        total_records: count,
        status: count > 0 ? 'loaded' : 'empty',
        database_type: 'in-memory-vector-store',
        embedding_model: localLLM.getLoadedModelName() || process.env.MINON_MODEL || 'initializing',
        embedding_dimension: localLLM.getEmbeddingDimension(),
        description: 'Korea Infrastructure Safety Corporation petition database'
      }
    });
  } catch (error) {
    console.error('[vector-api] Failed to get stats:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to retrieve vector store statistics'
    });
  }
}

// API endpoint to reload petition data
export async function reloadVectorData(req: Request, res: Response) {
  try {
    const count = await reloadPetitionData();
    
    res.json({
      success: true,
      data: {
        message: 'Korean petition data reloaded successfully',
        total_records: count,
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error('[vector-api] Failed to reload data:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reload petition data'
    });
  }
}

// API endpoint to search similar petitions
export async function searchSimilarPetitions(req: Request, res: Response) {
  try {
    const { query, limit = 5 } = req.body;
    
    if (!query || typeof query !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Query parameter is required and must be a string'
      });
    }

    const results = await vectorStore.searchSimilar(query, parseInt(limit));
    
    res.json({
      success: true,
      data: {
        query,
        results: results.map(r => ({
          id: r.id,
          title: r.title,
          content: r.content.substring(0, 200) + '...',
          department: r.department,
          category: r.category,
          similarity: r.similarity,
        })),
        total_found: results.length
      }
    });
  } catch (error) {
    console.error('[vector-api] Search failed:', error);
    res.status(500).json({
      success: false,
      error: 'Search operation failed'
    });
  }
}

// API endpoint to clear all vector data
export async function clearVectorData(req: Request, res: Response) {
  try {
    await vectorStore.clearAllData();
    
    res.json({
      success: true,
      data: {
        message: 'All vector data cleared successfully',
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error('[vector-api] Failed to clear data:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to clear vector data'
    });
  }
}
