/* The words, how wide each picture is and how many seconds the journey stays.
 * Kept apart from the code so that they are easy to change. One entry per scene,
 * in order. `lean` is how far the journey leans in during a stay (0.13 if left
 * out): none for the snowflake, or its tips would grow out of the picture. */
SFS.story = [
  {
    id: 'web', name: 'Web of galaxies', metres: 4.7e24, stay: 25,
    title: 'Start with hydrogen',
    text: 'Nearly all of it was made in the first few minutes. Then gravity went to work, pulling it into threads and knots hundreds of millions of light-years long. Every bright knot is a crowd of galaxies.',
    tap: 'Tap to drop in something heavy',
    has: { hydrogen: true },
  },
  {
    id: 'galaxy', name: 'Galaxy', metres: 1.4e21, stay: 22,
    title: 'Wait half a billion years',
    text: 'Inside each knot, gas falls in, spins up and flattens into a disc. It lights up with stars. When another galaxy swings past, its pull draws out long arms.',
    tap: 'Tap to send a galaxy past',
    has: { hydrogen: true },
  },
  {
    id: 'remnant', name: 'Exploding star', metres: 1.9e17, stay: 27,
    title: 'Blow up a star',
    text: 'There was no oxygen at the beginning. It is made inside big stars and thrown out when they explode. The teal is oxygen, and that is really its colour. Every snowflake that ever fell needed a blast like this one.',
    tap: 'Tap to set off another star',
    has: { hydrogen: true, oxygen: true },
  },
  {
    id: 'disc', name: 'Young sun', metres: 1e13, stay: 23,
    title: 'Let the dust settle',
    text: 'It falls into a spinning disc around a new sun. Far enough out, it is cold enough for water to freeze onto dust. That edge is called the snow line. The first snow here fell 4.6 billion years ago, before there was any ground to land on.',
    tap: 'Tap the disc to add a planet',
    has: { hydrogen: true, oxygen: true, cold: true },
  },
  {
    id: 'earth', name: 'Earth', metres: 2e7, stay: 22,
    title: 'Add an ocean',
    text: 'Leave it in the sun. Water goes up as vapour, the turning planet winds the wind into storms, and the storms carry the water somewhere cold.',
    tap: 'Tap to stir up a storm',
    has: { hydrogen: true, oxygen: true, cold: true },
  },
  {
    id: 'valley', name: 'Valley', metres: 2e3, stay: 24,
    title: 'Wait for a cold night',
    text: 'High in the cloud, a speck of dust gathers a film of ice and starts to fall. It takes about half an hour to come down.',
    tap: 'Tap to send a gust',
    has: { hydrogen: true, oxygen: true, cold: true },
  },
  {
    id: 'snowflake', name: 'Snowflake', metres: 5e-3, stay: 52, lean: 0,
    title: 'Let it grow',
    text: 'All six arms feel the same air at the same moment, so they grow alike. No two flakes fall the same way, so no two are the same. You can steer this one: warmer, colder, wetter, drier.',
    tap: 'Tap the ice to ring it',
    has: { hydrogen: true, oxygen: true, cold: true },
  },
  {
    id: 'lattice', name: 'Ice', metres: 3e-9, stay: 24,
    title: 'Look inside the ice',
    text: 'Each water molecule is one oxygen holding two hydrogens, and it hangs on to four neighbours. The tidy way to do that makes rings of six. That is why every snowflake has six sides.',
    tap: 'Tap to warm a spot',
    has: { hydrogen: true, oxygen: true, cold: true },
  },
  {
    id: 'atom', name: 'Hydrogen atom', metres: 1.2e-9, stay: 28,
    title: 'Find the oldest part',
    text: 'One hydrogen atom. Its core is 13.8 billion years old. The cloud is everywhere its one electron might be. As far as we can tell, the web of galaxies grew from ripples smaller than this. So if you keep going down, you come out at the top.',
    tap: 'Tap to send in some light',
    has: { hydrogen: true },
  },
];
