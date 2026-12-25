import type { ItemId } from '../shared/items';

const files = import.meta.glob<string>('./items/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

const pictures = new Map<ItemId, HTMLImageElement>();

/** The drawing for an item. It loads in the background the first time. */
export function itemPicture(id: ItemId): HTMLImageElement {
  const known = pictures.get(id);
  if (known) return known;
  const image = new Image();
  image.alt = '';
  image.src = files[`./items/item-${id}.svg`] ?? '';
  pictures.set(id, image);
  return image;
}
