// Place packs. Each round the host's browser picks one place from the packs the
// host chose; everyone but the outsider sees it, with one of its roles.
//
// A place's name reads well after "the" ("the bakery", "the Mars colony"), since
// the screen puts it in sentences. Roles are people who could plausibly be there,
// one person each (a player's card shows theirs under "Your role"), so a question
// about the place can be answered from any of them. Spelling is American, as on the
// rest of the site. Every place name must be unique across all packs: the screen
// finds a place's pack by its name.
//
// To add a pack, add an entry here (15 to 25 places, 6 to 8 roles each): it shows
// up in the waiting room by itself.
export const PACKS = {
  town: {
    name: 'Around town',
    blurb: 'everyday places',
    places: [
      { name: 'bakery', roles: ['baker', 'cake decorator', 'cashier', 'delivery driver', 'customer picking up a birthday cake', 'apprentice on the early shift', 'food inspector'] },
      { name: 'laundromat', roles: ['owner', 'student with a mountain of laundry', 'person waiting for a dryer', 'repair technician', 'dry-cleaning customer', 'person who lost a sock'] },
      { name: 'dentist’s office', roles: ['dentist', 'hygienist', 'receptionist', 'nervous patient', 'kid with a loose tooth', 'sales rep with free toothbrushes', 'patient reading old magazines'] },
      { name: 'hair salon', roles: ['stylist', 'colorist', 'assistant who sweeps up', 'client after a whole new look', 'client in for a trim', 'bride-to-be', 'receptionist'] },
      { name: 'post office', roles: ['counter clerk', 'mail carrier', 'person mailing a package overseas', 'person picking up a missed delivery', 'stamp collector', 'sorting supervisor', 'customer buying stamps'] },
      { name: 'fire station', roles: ['firefighter', 'fire chief', 'dispatcher', 'trainee', 'teacher with a visiting class', 'mechanic fixing the truck', 'firefighter cooking dinner'] },
      { name: 'car wash', roles: ['attendant', 'manager', 'driver of a muddy truck', 'person vacuuming their car', 'kid watching the brushes', 'wax specialist'] },
      { name: 'flower shop', roles: ['florist', 'delivery driver', 'wedding planner', 'customer saying sorry with roses', 'apprentice', 'grower dropping off tulips', 'funeral director'] },
      { name: 'pet store', roles: ['owner', 'fish tank cleaner', 'parent choosing a hamster', 'dog trainer', 'cashier', 'customer buying a chew toy', 'visiting vet'] },
      { name: 'hardware store', roles: ['clerk', 'key cutter', 'beginner putting up shelves', 'contractor in a hurry', 'paint mixer', 'store manager', 'delivery driver'] },
      { name: 'pizza place', roles: ['pizza maker', 'delivery rider', 'cashier', 'grandparent at a birthday dinner', 'dishwasher', 'customer arguing about pineapple', 'owner'] },
      { name: 'bowling alley', roles: ['lane mechanic', 'shoe-counter clerk', 'league champion', 'kid at a birthday party', 'snack-bar cook', 'coworker on a team night out', 'beginner with a heavy ball'] },
      { name: 'farmers’ market', roles: ['cheese seller', 'beekeeper selling honey', 'apple grower', 'street musician', 'market manager', 'shopper with a cloth bag', 'chef buying for a restaurant'] },
      { name: 'thrift store', roles: ['volunteer', 'shopper hunting for vintage jeans', 'donor dropping off boxes', 'manager', 'record collector', 'student furnishing a first apartment', 'price tagger'] },
      { name: 'driving school', roles: ['instructor', 'nervous student driver', 'examiner', 'receptionist', 'parent paying for lessons', 'student driver on a third try', 'mechanic'] },
      { name: 'coffee shop', roles: ['barista', 'regular with a usual order', 'student writing an essay', 'manager', 'pastry baker', 'person on a first date', 'remote worker taking up a whole table'] },
      { name: 'public pool', roles: ['lifeguard', 'swim coach', 'kid on the diving board', 'lap swimmer', 'cashier at the gate', 'pool cleaner', 'parent watching from the side'] },
      { name: 'garden center', roles: ['plant expert', 'cashier', 'shopper buying seeds', 'landscaper', 'café server', 'delivery driver', 'retiree choosing roses'] },
      { name: 'yoga studio', roles: ['teacher', 'beginner', 'regular in the front row', 'receptionist', 'person who fell asleep at the end', 'cleaner', 'visiting teacher'] },
      { name: 'town hall', roles: ['mayor', 'clerk', 'person getting married', 'resident with a complaint', 'security guard', 'local reporter', 'city council member'] },
    ],
  },
  away: {
    name: 'Out and about',
    blurb: 'trips and days out',
    places: [
      { name: 'ski lodge', roles: ['ski instructor', 'lift operator', 'beginner with sore legs', 'snowboarder', 'ski patroller', 'hot chocolate server', 'parent on a winter vacation'] },
      { name: 'campground', roles: ['camp host', 'parent pitching a huge tent', 'hiker passing through', 'park ranger', 'camper who forgot the tent poles', 'scout leader', 'camper toasting marshmallows'] },
      { name: 'lighthouse', roles: ['keeper', 'tour guide', 'visiting painter', 'coast guard officer', 'photographer', 'birdwatcher', 'maintenance engineer'] },
      { name: 'ferry', roles: ['captain', 'deckhand', 'ticket checker', 'truck driver on board', 'seasick passenger', 'café worker', 'tourist with a camera'] },
      { name: 'airport lounge', roles: ['lounge host', 'bartender', 'business traveler', 'parent on a delayed flight', 'pilot on a break', 'cleaner', 'celebrity in sunglasses'] },
      { name: 'water park', roles: ['lifeguard', 'slide attendant', 'kid on the biggest slide', 'parent holding the towels', 'ticket seller', 'snack-stand worker', 'first aid worker'] },
      { name: 'aquarium', roles: ['marine biologist', 'diver who feeds the sharks', 'tour guide', 'teacher with a school group', 'gift shop clerk', 'child pressed against the glass', 'ticket seller'] },
      { name: 'mini golf course', roles: ['owner', 'grandparent out on a Sunday', 'person on a date', 'kid who keeps losing the ball', 'groundskeeper', 'ice cream seller', 'very competitive uncle'] },
      { name: 'hot air balloon festival', roles: ['balloon pilot', 'ground crew member', 'passenger afraid of heights', 'photographer', 'weather forecaster', 'food truck cook', 'announcer'] },
      { name: 'botanical garden', roles: ['gardener', 'tour guide', 'botanist', 'painter at an easel', 'wedding guest', 'teacher with a school group', 'café server'] },
      { name: 'seaside pier', roles: ['arcade worker', 'person fishing off the end', 'ice cream seller', 'street magician', 'tourist on a day trip', 'person guarding fries from seagulls', 'lifeguard'] },
      { name: 'mountain hut', roles: ['hut keeper', 'climber', 'hiker who took a wrong turn', 'mountain guide', 'cook', 'rescue team member', 'photographer'] },
      { name: 'canal boat', roles: ['skipper', 'lock keeper', 'retiree on vacation', 'dog walker on the towpath', 'kid steering for the first time', 'boat mechanic'] },
      { name: 'wildlife safari', roles: ['guide', 'driver', 'photographer with a long lens', 'honeymooner', 'park ranger', 'camp cook', 'birdwatcher'] },
      { name: 'highway diner', roles: ['short-order cook', 'server', 'truck driver', 'kid on a road trip', 'local sheriff', 'dishwasher', 'teenager sharing a milkshake'] },
      { name: 'escape room', roles: ['game master', 'team captain', 'player who solves every puzzle', 'player who panics', 'player celebrating a birthday', 'actor in costume', 'staff member resetting the room'] },
      { name: 'ice rink', roles: ['skating coach', 'ice resurfacing driver', 'figure skater', 'hockey player', 'beginner clinging to the wall', 'skate rental clerk', 'hot drinks seller'] },
      { name: 'planetarium', roles: ['astronomer', 'show presenter', 'projection technician', 'student on a class trip', 'person on a date', 'gift shop clerk', 'amateur stargazer'] },
      { name: 'hot springs', roles: ['attendant', 'massage therapist', 'tourist', 'local who comes every day', 'towel folder', 'guide', 'bather who stayed in too long'] },
      { name: 'karaoke bar', roles: ['host', 'bartender', 'singer who knows every word', 'shy singer', 'guest at a birthday party', 'sound technician', 'regular who always sings the same song'] },
    ],
  },
  work: {
    name: 'Behind the scenes',
    blurb: 'where people work',
    places: [
      { name: 'TV news studio', roles: ['news anchor', 'meteorologist', 'camera operator', 'producer', 'makeup artist', 'guest expert', 'intern fetching coffee'] },
      { name: 'recording studio', roles: ['sound engineer', 'singer', 'drummer', 'producer', 'songwriter', 'band manager', 'person delivering pizza'] },
      { name: 'restaurant kitchen', roles: ['head chef', 'sous chef', 'pastry chef', 'dishwasher', 'server picking up plates', 'trainee cook', 'supplier delivering fish'] },
      { name: 'newspaper office', roles: ['editor', 'reporter', 'photographer', 'crossword writer', 'fact checker', 'intern', 'advice columnist'] },
      { name: 'call center', roles: ['agent', 'team leader', 'new hire on day one', 'IT support worker', 'quality checker listening in', 'cleaner', 'manager'] },
      { name: 'car factory', roles: ['assembly line worker', 'robot technician', 'paint shop worker', 'quality inspector', 'factory manager', 'test driver', 'visitor on a tour'] },
      { name: 'warehouse', roles: ['forklift driver', 'picker', 'packer', 'delivery driver', 'security guard', 'supervisor', 'temp worker on day one'] },
      { name: 'toy factory', roles: ['toy designer', 'safety tester', 'machine operator', 'packer', 'marketing manager', 'kid on a test panel', 'delivery driver'] },
      { name: 'recycling center', roles: ['sorter', 'truck driver', 'machine operator', 'tour guide', 'resident dropping off bottles', 'manager', 'inspector'] },
      { name: 'auction house', roles: ['auctioneer', 'art expert', 'wealthy bidder', 'bidder on the phone', 'nervous seller', 'art handler', 'security guard'] },
      { name: 'vet clinic', roles: ['vet', 'vet tech', 'receptionist', 'dog owner', 'cat owner', 'farmer with a lamb', 'intern'] },
      { name: 'radio station', roles: ['DJ', 'producer', 'news anchor', 'traffic reporter', 'guest musician', 'caller who won a prize', 'technician'] },
      { name: 'fashion show', roles: ['designer', 'model', 'makeup artist', 'hairstylist', 'dresser', 'photographer', 'stage manager'] },
      { name: 'courtroom', roles: ['judge', 'defense lawyer', 'prosecutor', 'witness', 'juror', 'court reporter', 'bailiff'] },
      { name: 'mail sorting center', roles: ['sorter', 'machine operator', 'truck driver', 'supervisor', 'night shift worker', 'mail carrier', 'trainee'] },
      { name: 'video game studio', roles: ['game designer', 'programmer', 'artist', 'tester', 'sound designer', 'producer', 'voice actor'] },
      { name: 'science lab', roles: ['lead scientist', 'lab assistant', 'PhD student', 'safety officer', 'visiting professor', 'cleaner', 'volunteer for a study'] },
      { name: 'bee farm', roles: ['beekeeper', 'honey bottler', 'visitor in a veil', 'farm owner', 'candle maker', 'store clerk', 'teacher with a school group'] },
      { name: 'bike repair shop', roles: ['mechanic', 'owner', 'cyclist with a flat tire', 'bike courier', 'kid with a squeaky bike', 'racer', 'delivery driver'] },
      { name: 'puppet theater', roles: ['puppeteer', 'voice artist', 'set builder', 'ticket seller', 'kid in the front row', 'parent', 'costume maker'] },
    ],
  },
  tall: {
    name: 'Tall tales',
    blurb: 'history, fantasy and space',
    places: [
      { name: 'castle banquet', roles: ['king', 'queen', 'jester', 'cook', 'knight', 'servant pouring the cider', 'visiting ambassador'] },
      { name: 'school of magic', roles: ['principal', 'spells teacher', 'first-year student', 'janitor', 'librarian of old scrolls', 'student who set a cauldron on fire', 'visiting inspector'] },
      { name: 'Mars colony', roles: ['commander', 'greenhouse gardener', 'engineer', 'doctor', 'rover driver', 'new arrival', 'radio operator'] },
      { name: 'haunted house', roles: ['ghost', 'ghost hunter', 'new owner', 'real estate agent', 'nervous guest', 'medium', 'caretaker'] },
      { name: 'Viking longship', roles: ['chieftain', 'rower', 'navigator', 'storyteller', 'cook', 'lookout', 'young sailor on a first voyage'] },
      { name: 'Roman bathhouse', roles: ['bath attendant', 'senator', 'gladiator', 'masseur', 'merchant', 'furnace stoker', 'poet reciting verses'] },
      { name: 'dragon’s lair', roles: ['dragon', 'knight', 'treasure hunter', 'captured prince', 'wizard', 'squire', 'bard'] },
      { name: 'time machine lab', roles: ['inventor', 'assistant', 'visitor from the future', 'investor', 'security guard', 'lost knight from the past', 'cleaner who pressed the wrong button'] },
      { name: 'desert island', roles: ['castaway', 'shipwrecked cook', 'treasure hunter', 'rescue helicopter pilot', 'tourist who missed the boat', 'island hermit', 'person writing a message in a bottle'] },
      { name: 'gold rush town', roles: ['prospector', 'saloon owner', 'banker', 'sheriff', 'blacksmith', 'stagecoach driver', 'newspaper printer'] },
      { name: 'ancient tomb dig', roles: ['archaeologist', 'photographer', 'local guide', 'museum curator', 'digger', 'translator of old writing', 'film crew member'] },
      { name: 'superhero hideout', roles: ['superhero', 'sidekick', 'gadget inventor', 'butler', 'retired hero', 'villain in disguise', 'reporter who knows the secret'] },
      { name: 'alien spaceship', roles: ['captain', 'alien scientist', 'abducted farmer', 'engineer', 'translator robot', 'stowaway', 'ship’s cook'] },
      { name: 'underwater city', roles: ['mayor', 'submarine pilot', 'seaweed farmer', 'tourist in a diving suit', 'engineer fixing a leak', 'marine scientist', 'pearl merchant'] },
      { name: 'medieval tournament', roles: ['knight', 'herald', 'squire', 'blacksmith', 'royal judge', 'cheering crowd member', 'pie seller'] },
      { name: 'smugglers’ cove', roles: ['smuggler', 'lookout', 'customs officer', 'ship’s captain', 'innkeeper', 'fisher who saw too much', 'cabin boy'] },
      { name: 'royal coronation', roles: ['new monarch', 'crown bearer', 'royal guard', 'foreign ambassador', 'palace chef', 'TV commentator', 'flag waver in the crowd'] },
      { name: 'robot factory', roles: ['robot', 'engineer', 'inventor', 'quality tester', 'robot that went wrong', 'salesperson', 'visitor on a tour'] },
      { name: 'Stone Age camp', roles: ['cave painter', 'hunter', 'tribe elder', 'fire keeper', 'toolmaker', 'child learning to fish', 'storyteller'] },
      { name: 'fairy-tale cottage', roles: ['woodcutter', 'grandmother', 'witch next door', 'lost child', 'talking cat', 'traveling peddler', 'prince asking for directions'] },
    ],
  },
};

/** The packs a new room starts with. */
export const DEFAULT_PACKS = ['town', 'away'];
