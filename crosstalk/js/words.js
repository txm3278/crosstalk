// Secret-word packs. Each game deals 8 different words, 4 per team, from the
// packs the host picks plus any words of their own. Concrete nouns work best:
// they give encryptors lots of angles for clues.
//
// To add a pack, add an entry here: it shows up in the lobby automatically.
// `level` is how hard its words are to clue without giving them away: easy
// packs are everyday things with lots of angles; hard ones are narrower, so a
// clue that works for your team tends to work for the other team too.
export const PACKS = {
  classic: {
    name: 'Classic',
    level: 'medium',
    words: [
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
    ],
  },
  food: {
    name: 'Food & drink',
    level: 'easy',
    words: [
      'avocado', 'bacon', 'bagel', 'banana', 'barbecue', 'biscuit', 'blueberry', 'broccoli', 'brownie', 'burrito',
      'butter', 'cabbage', 'caramel', 'cereal', 'cheese', 'chili', 'cinnamon', 'croissant', 'cucumber', 'cupcake',
      'curry', 'donut', 'dumpling', 'espresso', 'fondue', 'garlic', 'ginger', 'gravy', 'hamburger', 'hotdog',
      'jam', 'kebab', 'ketchup', 'lasagna', 'lemonade', 'lime', 'lollipop', 'mango', 'marshmallow', 'meatball',
      'milkshake', 'muffin', 'mustard', 'noodle', 'omelette', 'onion', 'pancake', 'pasta', 'peanut', 'pepper',
      'pie', 'pineapple', 'pretzel', 'pudding', 'radish', 'ramen', 'salad', 'salsa', 'sausage', 'smoothie',
      'soup', 'spaghetti', 'sushi', 'taco', 'tea', 'toffee', 'tortilla', 'truffle', 'vanilla', 'vinegar',
      'walnut', 'watermelon', 'yogurt',
    ],
  },
  nature: {
    name: 'Animals & nature',
    level: 'easy',
    words: [
      'alligator', 'antelope', 'badger', 'beaver', 'bison', 'buffalo', 'canary', 'caterpillar', 'cheetah', 'chameleon',
      'coyote', 'crab', 'crow', 'daisy', 'deer', 'dragonfly', 'duck', 'eel', 'falcon', 'ferret',
      'firefly', 'flamingo', 'gecko', 'giraffe', 'gorilla', 'hedgehog', 'hippo', 'hummingbird', 'jaguar', 'jellyfish',
      'koala', 'ladybug', 'lemur', 'leopard', 'lily', 'llama', 'magpie', 'meadow', 'moose', 'moss',
      'mosquito', 'oak', 'orchid', 'ostrich', 'otter', 'peacock', 'pebble', 'pelican', 'pine', 'pony',
      'porcupine', 'puffin', 'raccoon', 'reef', 'rhino', 'robin', 'rose', 'salmon', 'scorpion', 'seal',
      'seaweed', 'sloth', 'squid', 'squirrel', 'stork', 'sunflower', 'swan', 'termite', 'thistle', 'toad',
      'tulip', 'vulture', 'walrus', 'wasp', 'willow', 'woodpecker', 'worm',
    ],
  },
  places: {
    name: 'Places',
    level: 'medium',
    words: [
      'airport', 'alley', 'aquarium', 'arcade', 'balcony', 'bank', 'barn', 'basement', 'boardwalk', 'bookstore',
      'cabin', 'cafe', 'campsite', 'casino', 'cellar', 'chapel', 'cinema', 'classroom', 'courthouse', 'dock',
      'embassy', 'factory', 'farm', 'firehouse', 'garage', 'greenhouse', 'gym', 'highway', 'igloo', 'jail',
      'laboratory', 'laundromat', 'mall', 'market', 'marina', 'mine', 'monastery', 'motel', 'observatory', 'office',
      'opera', 'park', 'pharmacy', 'pier', 'planetarium', 'playground', 'prison', 'pub', 'ranch', 'restaurant',
      'rooftop', 'school', 'shipyard', 'skatepark', 'stable', 'subway', 'supermarket', 'vineyard', 'warehouse', 'zoo',
    ],
  },
  science: {
    name: 'Science & space',
    level: 'hard',
    words: [
      'acid', 'antenna', 'asteroid', 'atom', 'bacteria', 'beaker', 'cell', 'chemistry', 'circuit', 'constellation',
      'crater', 'electron', 'element', 'experiment', 'fossil', 'formula', 'fuse', 'gear', 'gene', 'gravity',
      'helium', 'hologram', 'hydrogen', 'laser', 'lens', 'lever', 'meteorite', 'microchip', 'molecule', 'nebula',
      'neutron', 'nucleus', 'orbit', 'oxygen', 'particle', 'pendulum', 'plasma', 'prism', 'proton', 'pulley',
      'pulse', 'quasar', 'radar', 'radiation', 'rover', 'spectrum', 'supernova', 'thermometer', 'turbine', 'vaccine',
      'vacuum', 'virus', 'voltage', 'wavelength',
    ],
  },
  myth: {
    name: 'Myths & monsters',
    level: 'medium',
    words: [
      'banshee', 'cauldron', 'cemetery', 'cobweb', 'coffin', 'crypt', 'curse', 'demon', 'dungeon', 'elf',
      'fairy', 'fang', 'genie', 'ghoul', 'goblin', 'gargoyle', 'golem', 'graveyard', 'griffin', 'hex',
      'hydra', 'imp', 'kraken', 'minotaur', 'mummy', 'ogre', 'oracle', 'phantom', 'phoenix', 'pixie',
      'potion', 'raven', 'relic', 'rune', 'serpent', 'siren', 'spell', 'sphinx', 'tomb', 'troll',
      'warlock', 'werewolf', 'witch', 'wraith', 'yeti', 'zombie',
    ],
  },
};

export const DEFAULT_PACKS = ['classic'];

/** The classic list on its own (used by the tests and as the default). */
export const WORDS = PACKS.classic.words;
