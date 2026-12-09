// Secret-word pool. Each game deals 8 different words, 4 per team.
// Concrete nouns work best: they give encryptors lots of angles for clues.
// To add a themed pack, export another array and pass it as the `words`
// argument of act() when starting a game.
export const WORDS = [
  'anchor', 'apple', 'arrow', 'attic', 'avalanche', 'bakery', 'balloon', 'bamboo', 'bandage', 'banjo',
  'barrel', 'basket', 'battery', 'beach', 'beard', 'bee', 'bell', 'bicycle', 'blanket', 'blizzard',
  'bone', 'book', 'bottle', 'bowl', 'bracelet', 'bread', 'brick', 'bridge', 'broom', 'bubble',
  'bucket', 'butterfly', 'button', 'cactus', 'cake', 'camel', 'camera', 'candle', 'cannon', 'canoe',
  'canyon', 'carpet', 'carrot', 'castle', 'cathedral', 'cave', 'cello', 'chain', 'chalk', 'cherry',
  'chess', 'chimney', 'chocolate', 'circus', 'cliff', 'clock', 'cloud', 'coconut', 'coffee', 'comet',
  'compass', 'cookie', 'copper', 'coral', 'crayon', 'crown', 'crystal', 'cupboard', 'curtain', 'cushion',
  'dagger', 'desert', 'diamond', 'dinosaur', 'doctor', 'dolphin', 'dragon', 'drum', 'eagle', 'earthquake',
  'echo', 'eclipse', 'elephant', 'elevator', 'engine', 'envelope', 'feather', 'fence', 'ferry', 'fireworks',
  'flag', 'flute', 'fog', 'forest', 'fountain', 'fox', 'frog', 'galaxy', 'garden', 'ghost',
  'giant', 'glacier', 'glove', 'goat', 'gold', 'guitar', 'hammer', 'harbor', 'harp', 'helmet',
  'honey', 'horizon', 'horse', 'hospital', 'hotel', 'island', 'ivory', 'jacket', 'jelly', 'jungle',
  'kangaroo', 'kettle', 'key', 'kitchen', 'kite', 'knight', 'ladder', 'lake', 'lantern', 'lava',
  'lemon', 'library', 'lighthouse', 'lightning', 'lion', 'lizard', 'lobster', 'lock', 'magnet', 'mailbox',
  'map', 'marble', 'mask', 'maze', 'medal', 'mermaid', 'meteor', 'microscope', 'mirror', 'monkey',
  'moon', 'mountain', 'mud', 'museum', 'mushroom', 'needle', 'nest', 'newspaper', 'ninja', 'oasis',
  'ocean', 'octopus', 'orchestra', 'owl', 'paint', 'palace', 'panda', 'parachute', 'parrot', 'passport',
  'peach', 'pearl', 'pencil', 'penguin', 'piano', 'pickle', 'pillow', 'pilot', 'pirate', 'pizza',
  'planet', 'plum', 'pocket', 'popcorn', 'potato', 'pumpkin', 'puzzle', 'pyramid', 'queen', 'rabbit',
  'radio', 'railway', 'rain', 'rainbow', 'robot', 'rocket', 'rope', 'ruby', 'saddle', 'sail',
  'salt', 'sandwich', 'satellite', 'saw', 'scarecrow', 'scissors', 'shadow', 'shark', 'shell', 'ship',
  'shoe', 'silk', 'skeleton', 'skull', 'sled', 'snail', 'snow', 'soap', 'spider', 'sponge',
  'spoon', 'stadium', 'star', 'statue', 'storm', 'submarine', 'sugar', 'sun', 'swamp', 'sword',
  'tank', 'telescope', 'temple', 'tent', 'theater', 'thunder', 'ticket', 'tiger', 'toast', 'tomato',
  'tornado', 'torch', 'tower', 'tractor', 'treasure', 'tree', 'trumpet', 'tunnel', 'turtle', 'umbrella',
  'unicorn', 'vampire', 'vault', 'violin', 'volcano', 'waffle', 'wallet', 'wand', 'waterfall', 'whale',
  'wheel', 'whistle', 'window', 'wizard', 'wolf', 'yacht', 'zebra', 'zipper',
];
