export interface SearchEquipment {
  name?: string;
  baseType: string;
  rarity?: string;
  league?: string;
}

export function equipmentSearchUrl(item: SearchEquipment): string {
  const query = {
    query: {
      status: { option: 'any' },
      ...(item.rarity === 'Unique' && item.name ? { name: item.name } : {}),
      type: item.baseType,
      stats: [{ type: 'and', filters: [] }],
    },
    sort: { price: 'asc' },
  };
  return `https://poe.game.qq.com/trade2/search/poe2/${encodeURIComponent(item.league || '永久')}?q=${encodeURIComponent(JSON.stringify(query))}`;
}
