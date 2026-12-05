import type { Question } from './types';
import { EXTRA_SEED_QUESTIONS } from './seed-extra';

/**
 * Banco de emergencia.
 *
 * El motor principal es la IA (Workers AI). Estas preguntas solo se usan si la
 * generación falla (por ejemplo, en desarrollo local sin conexión a Workers AI)
 * para que la partida nunca se quede bloqueada. Están revisadas y son factuales.
 *
 * Las preguntas de `seed-extra.ts` amplían el banco para que el respaldo no se
 * agote en dos o tres partidas seguidas.
 */
const CORE_SEED_QUESTIONS: Question[] = [
  // Historia
  {
    category: 'Historia',
    difficulty: 'facil',
    text: '¿En qué año llegó el ser humano a la Luna por primera vez?',
    options: ['1965', '1969', '1972', '1975'],
    correctIndex: 1,
    explanation: 'La misión Apolo 11 alunizó el 20 de julio de 1969. Neil Armstrong fue la primera persona en pisar la Luna.',
  },
  {
    category: 'Historia',
    difficulty: 'media',
    text: '¿Qué civilización construyó las pirámides de Giza?',
    options: ['El Imperio romano', 'El antiguo Egipto', 'La civilización maya', 'La antigua Grecia'],
    correctIndex: 1,
    explanation: 'Las pirámides de Giza se construyeron en el antiguo Egipto hace unos 4.500 años.',
  },
  {
    category: 'Historia',
    difficulty: 'dificil',
    text: '¿Quién fue el primer emperador de Roma?',
    options: ['Julio César', 'Augusto', 'Nerón', 'Trajano'],
    correctIndex: 1,
    explanation: 'Octavio, conocido como Augusto, se convirtió en el primer emperador de Roma en el año 27 a. C.',
  },

  // Geografía
  {
    category: 'Geografía',
    difficulty: 'media',
    text: '¿Cuál es la capital de Australia?',
    options: ['Sídney', 'Melbourne', 'Canberra', 'Perth'],
    correctIndex: 2,
    explanation: 'Canberra es la capital de Australia desde 1913, aunque Sídney es su ciudad más poblada.',
  },
  {
    category: 'Geografía',
    difficulty: 'media',
    text: '¿Cuál es el río más caudaloso del mundo?',
    options: ['El Nilo', 'El Amazonas', 'El Misisipi', 'El Yangtsé'],
    correctIndex: 1,
    explanation: 'El Amazonas es el río más caudaloso del mundo: vierte al océano más agua que los siguientes siete ríos juntos.',
  },
  {
    category: 'Geografía',
    difficulty: 'facil',
    text: '¿Cuál es el desierto cálido más grande del mundo?',
    options: ['El Gobi', 'El Kalahari', 'El Sahara', 'El Atacama'],
    correctIndex: 2,
    explanation: 'El Sahara, en el norte de África, es el desierto cálido más extenso del planeta.',
  },

  // Ciencia
  {
    category: 'Ciencia',
    difficulty: 'facil',
    text: '¿Qué planeta es conocido como el planeta rojo?',
    options: ['Venus', 'Marte', 'Júpiter', 'Mercurio'],
    correctIndex: 1,
    explanation: 'Marte se ve rojizo por el óxido de hierro de su superficie, por eso se le llama el planeta rojo.',
  },
  {
    category: 'Ciencia',
    difficulty: 'media',
    text: '¿Cuál es el símbolo químico del oro?',
    options: ['Ag', 'Au', 'Fe', 'Cu'],
    correctIndex: 1,
    explanation: 'El símbolo Au viene del latín aurum. Ag es la plata, Fe el hierro y Cu el cobre.',
  },
  {
    category: 'Ciencia',
    difficulty: 'media',
    text: '¿Qué gas necesitan las plantas para realizar la fotosíntesis?',
    options: ['Oxígeno', 'Nitrógeno', 'Dióxido de carbono', 'Hidrógeno'],
    correctIndex: 2,
    explanation: 'En la fotosíntesis las plantas absorben dióxido de carbono y liberan oxígeno.',
  },

  // Cine
  {
    category: 'Cine',
    difficulty: 'media',
    text: '¿Quién dirigió la película "Tiburón" de 1975?',
    options: ['George Lucas', 'Steven Spielberg', 'Alfred Hitchcock', 'Ridley Scott'],
    correctIndex: 1,
    explanation: '"Tiburón" fue dirigida por Steven Spielberg y está considerada uno de los grandes clásicos del cine de suspense.',
  },
  {
    category: 'Cine',
    difficulty: 'facil',
    text: '¿Qué actor interpreta a Jack Sparrow en "Piratas del Caribe"?',
    options: ['Brad Pitt', 'Johnny Depp', 'Tom Cruise', 'Orlando Bloom'],
    correctIndex: 1,
    explanation: 'Johnny Depp dio vida al capitán Jack Sparrow en la saga "Piratas del Caribe".',
  },
  {
    category: 'Cine',
    difficulty: 'facil',
    text: '¿En qué película de Disney el protagonista es un león llamado Simba?',
    options: ['El libro de la selva', 'El rey león', 'Bambi', 'Zootrópolis'],
    correctIndex: 1,
    explanation: 'Simba es el protagonista de "El rey león", estrenada por Disney en 1994.',
  },

  // Música
  {
    category: 'Música',
    difficulty: 'facil',
    text: '¿Cuántas cuerdas tiene una guitarra española clásica?',
    options: ['4', '5', '6', '7'],
    correctIndex: 2,
    explanation: 'La guitarra española clásica tiene seis cuerdas.',
  },
  {
    category: 'Música',
    difficulty: 'media',
    text: '¿Qué instrumento tiene 88 teclas en su versión estándar?',
    options: ['El órgano', 'El piano', 'El acordeón', 'El clavecín'],
    correctIndex: 1,
    explanation: 'Un piano estándar tiene 88 teclas: 52 blancas y 36 negras.',
  },
  {
    category: 'Música',
    difficulty: 'media',
    text: '¿Qué grupo británico publicó el álbum "Abbey Road"?',
    options: ['The Rolling Stones', 'The Beatles', 'Queen', 'Pink Floyd'],
    correctIndex: 1,
    explanation: '"Abbey Road" es un álbum de The Beatles publicado en 1969.',
  },

  // Deportes
  {
    category: 'Deportes',
    difficulty: 'facil',
    text: '¿Cuántos jugadores de un mismo equipo hay en el campo en un partido de fútbol?',
    options: ['9', '10', '11', '12'],
    correctIndex: 2,
    explanation: 'Cada equipo de fútbol juega con 11 jugadores, incluido el portero.',
  },
  {
    category: 'Deportes',
    difficulty: 'facil',
    text: '¿Cada cuántos años se celebran los Juegos Olímpicos de verano?',
    options: ['2', '3', '4', '5'],
    correctIndex: 2,
    explanation: 'Los Juegos Olímpicos de verano se celebran cada cuatro años.',
  },
  {
    category: 'Deportes',
    difficulty: 'media',
    text: '¿En qué deporte se golpea un volante con una raqueta?',
    options: ['Tenis', 'Bádminton', 'Squash', 'Pádel'],
    correctIndex: 1,
    explanation: 'El bádminton se juega con un volante, también llamado pluma, en lugar de una pelota.',
  },

  // Arte
  {
    category: 'Arte',
    difficulty: 'media',
    text: '¿Quién pintó "La noche estrellada"?',
    options: ['Pablo Picasso', 'Vincent van Gogh', 'Claude Monet', 'Salvador Dalí'],
    correctIndex: 1,
    explanation: 'Vincent van Gogh pintó "La noche estrellada" en 1889.',
  },
  {
    category: 'Arte',
    difficulty: 'facil',
    text: '¿En qué museo se expone "La Mona Lisa"?',
    options: ['El Museo del Prado', 'La Galería Uffizi', 'El Museo del Louvre', 'El Museo Británico'],
    correctIndex: 2,
    explanation: '"La Mona Lisa", de Leonardo da Vinci, se expone en el Museo del Louvre de París.',
  },
  {
    category: 'Arte',
    difficulty: 'media',
    text: '¿Qué artista pintó el techo de la Capilla Sixtina?',
    options: ['Leonardo da Vinci', 'Miguel Ángel', 'Rafael', 'Donatello'],
    correctIndex: 1,
    explanation: 'Miguel Ángel pintó la bóveda de la Capilla Sixtina entre 1508 y 1512.',
  },

  // Cultura general
  {
    category: 'Cultura general',
    difficulty: 'facil',
    text: '¿Cuántos días tiene un año bisiesto?',
    options: ['364', '365', '366', '367'],
    correctIndex: 2,
    explanation: 'Un año bisiesto tiene 366 días porque se añade el 29 de febrero.',
  },
  {
    category: 'Cultura general',
    difficulty: 'facil',
    text: '¿Cuál es el idioma oficial de Brasil?',
    options: ['Español', 'Portugués', 'Inglés', 'Francés'],
    correctIndex: 1,
    explanation: 'Brasil es el único país de América del Sur donde el idioma oficial es el portugués.',
  },
  {
    category: 'Cultura general',
    difficulty: 'media',
    text: '¿Qué moneda se utiliza en Japón?',
    options: ['El yuan', 'El won', 'El yen', 'El ringgit'],
    correctIndex: 2,
    explanation: 'La moneda oficial de Japón es el yen.',
  },
];

export const SEED_QUESTIONS: Question[] = [...CORE_SEED_QUESTIONS, ...EXTRA_SEED_QUESTIONS];
