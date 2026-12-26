import { requestExpandedMode } from '@devvit/web/client';
import { button, el } from './dom';
import { ParcelView } from './parcel';

const open = (
  label: string,
  entry: string,
  style?: string
): HTMLButtonElement =>
  button(label, (event) => requestExpandedMode(event, entry), style);

const parcel = new ParcelView({ inline: true });
document
  .getElementById('app')
  ?.append(
    parcel.root,
    el(
      'nav',
      { class: 'launch', 'aria-label': 'Games' },
      open('Rush', 'rush', 'button primary'),
      open('Race', 'race'),
      open('Full screen', 'game')
    )
  );
