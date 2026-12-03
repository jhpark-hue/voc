// Re-export Milvus vector store as the main vector store
export { 
  type PetitionVector,
  milvusVectorStore as vectorStore,
  getSimilarPetitionContext,
  getDepartmentRecommendation
} from './milvus-vector-store';

// For backward compatibility
export async function reloadPetitionData(): Promise<number> {
  const { milvusVectorStore } = await import('./milvus-vector-store');
  return await milvusVectorStore.reloadPetitionData();
}

// Get department distribution in vector store
export async function getDepartmentDistribution(): Promise<{[department: string]: number}> {
  const { milvusVectorStore } = await import('./milvus-vector-store');
  
  try {
    const vectors = await milvusVectorStore.getVectors();
    const distribution: {[department: string]: number} = {};
    
    vectors.forEach(vector => {
      const dept = vector.department;
      distribution[dept] = (distribution[dept] || 0) + 1;
    });
    
    return distribution;
  } catch (error) {
    console.error('[vector-store] Failed to get department distribution:', error);
    return {};
  }
}