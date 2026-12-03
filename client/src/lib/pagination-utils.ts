export type PaginationItem = number | 'ellipsis';

export function getPaginationRange(
  currentPage: number,
  totalPages: number,
  windowSize: number = 2
): PaginationItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const items: PaginationItem[] = [];
  const leftBound = Math.max(2, currentPage - windowSize);
  const rightBound = Math.min(totalPages - 1, currentPage + windowSize);

  items.push(1);

  if (leftBound > 2) {
    items.push('ellipsis');
  }

  for (let i = leftBound; i <= rightBound; i++) {
    items.push(i);
  }

  if (rightBound < totalPages - 1) {
    items.push('ellipsis');
  }

  items.push(totalPages);

  return items;
}
