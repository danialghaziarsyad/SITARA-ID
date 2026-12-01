const categoryAssetByLabel: Record<string, string> = {
  'Kardus': '/category-kardus.png',
  'Plastik PET': '/category-plastik-pet.png',
  'Plastik HDPE': '/category-plastik-hdpe.png',
  'Kaleng': '/category-kaleng.png',
  'Kaleng (Aluminium)': '/category-kaleng.png',
  'Botol Kaca': '/category-botol-kaca.png',
  'Plastik Fleksibel': '/category-plastik-fleksibel.png',
}

export function categoryAsset(label: string | null | undefined) {
  if (!label) return null
  return categoryAssetByLabel[label] ?? null
}
