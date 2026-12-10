// Concert-pitch rehearsal editions. All lengths and harmony offsets are in quarter-note beats.
// A note with `true` at index 3 continues the preceding note without another attack.
const semitone = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function midi(pitch) {
  const [, letter, accidental, octave] = /^([A-G])([#b]?)(-?\d+)$/.exec(pitch);
  return 12 * (Number(octave) + 1) + semitone[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
}

// Hand-voiced piano reductions. The first pitch is the left-hand bass.
const voicings = Object.fromEntries(Object.entries({
  G: 'G2 D3 B3 D4', 'G/B': 'B2 D3 G3 D4', 'G/D': 'D3 G3 B3 D4', G6: 'G2 E3 B3 D4',
  G7: 'G2 F3 B3 D4', Em: 'E2 B2 G3 B3', 'Em/D': 'D2 G3 B3 E4',
  C: 'C3 G3 C4 E4', C7: 'C3 G3 Bb3 E4', 'C7sus/G': 'G2 F3 Bb3 C4',
  D: 'D3 A3 D4 F#4', 'D/F#': 'F#2 A3 D4 F#4', 'D/A': 'A2 F#3 A3 D4',
  D7: 'D3 F#3 A3 C4', 'D7/A': 'A2 F#3 C4 D4', 'D7/F#': 'F#2 A3 C4 D4',
  'D7/G': 'G2 F#3 A3 C4', 'D7/C': 'C3 F#3 A3 D4', 'D7/B': 'B2 F#3 A3 D4', 'D7sus/A': 'A2 G3 C4 D4',
  Am: 'A2 E3 A3 C4', 'Am/C': 'C3 E3 A3 C4', 'Am/E': 'E2 A3 C4 E4', Am7: 'A2 E3 G3 C4',
  'Am7/G': 'G2 C3 E3 A3', 'Am7/E': 'E2 G3 A3 C4', 'A/E': 'E2 A3 C#4 E4',
  A7: 'A2 G3 C#4 E4', 'A7/C#': 'C#3 G3 A3 E4', Bm: 'B2 F#3 B3 D4', 'Bm/F#': 'F#2 B3 D4 F#4',
  B7: 'B2 F#3 A3 D#4', 'F#7': 'F#2 E3 A#3 C#4', 'A#dim7/G': 'G2 E3 A#3 C#4',
  'C#dim7/Bb': 'Bb2 E3 G3 C#4', 'Bdim7/Ab': 'Ab2 F3 B3 D4', 'F/A': 'A2 F3 A3 C4',
  F: 'F2 C3 A3 F4', Fmaj7: 'F2 E3 A3 C4', Dm: 'D3 F3 A3 D4', 'Dm6/F': 'F2 A3 B3 D4',
  E7: 'E2 D3 G#3 B3', Eb: 'Eb3 G3 Bb3 Eb4', 'Eb/Bb': 'Bb2 G3 Bb3 Eb4',
  Bb: 'Bb2 F3 Bb3 D4', Bb7: 'Bb2 F3 Ab3 D4', 'Bb/D': 'D3 F3 Bb3 D4', 'Bb/F': 'F2 Bb3 D4 F4',
  Ab: 'Ab2 Eb3 Ab3 C4', 'Ab/C': 'C3 Eb3 Ab3 C4', F7: 'F2 A3 C4 Eb4', 'F7/A': 'A2 F3 C4 Eb4',
  Cm: 'C3 G3 C4 Eb4', Bm7: 'B2 D3 F#3 A3'
}).map(([symbol, pitches]) => [symbol, pitches.split(' ').map(midi)]));

// A bare pitch lasts one quarter. Examples: Eb5:.5, r:2, ~B4:.25 (tied in).
// Harmony changes have a zero-based beat prefix when they occur after the downbeat.
function bar(melody, harmony, accompanimentBeats) {
  const notes = melody.split(' ').map(token => {
    const tied = token.startsWith('~');
    const [pitch, duration = '1'] = (tied ? token.slice(1) : token).split(':');
    if (pitch === 'r') return [null, Number(duration)];
    const note = [midi(pitch), Number(duration), pitch];
    if (tied) note.push(true);
    return note;
  });
  const chords = harmony.split(' ').map(token => {
    const parts = token.split(':');
    const symbol = parts.pop();
    return [parts.length ? Number(parts[0]) : 0, voicings[symbol]];
  });
  return accompanimentBeats === undefined ? { notes, chords } : { notes, chords, accompanimentBeats };
}

// Right-hand line from the 1725 Notebook for Anna Magdalena Bach.
// Allen Garvin's public-domain Mutopia #75 transcription of the Bach-Gesellschaft edition.
const minuet = {
  id: 'minuet', title: 'Minuet in G Major', composer: 'Christian Petzold', period: 'Baroque',
  instrument: 'Violin', key: 'G major', fifths: 1, meter: [3, 4], bpm: 96, tempoWord: 'Moderato', clef: 'treble', pattern: 'waltz',
  edition: 'Complete minuet · both strains played once',
  credit: 'BWV Anh. 114. Keyboard melody arranged for violin and piano. Grace notes and ornaments are optional and omitted here.',
  source: 'Anna Magdalena Bach notebook · Mutopia #75', sourceUrl: 'https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=75',
  bars: [
    bar('D5 G4:.5 A4:.5 B4:.5 C5:.5', 'G 2:D7/A'),
    bar('D5 G4 G4', 'G/B'),
    bar('E5 C5:.5 D5:.5 E5:.5 F#5:.5', 'C'),
    bar('G5 G4 G4', 'G/B'),
    bar('C5 D5:.5 C5:.5 B4:.5 A4:.5', 'Am7'),
    bar('B4 C5:.5 B4:.5 A4:.5 G4:.5', 'G'),
    bar('F#4 G4:.5 A4:.5 B4:.5 G4:.5', 'D 1:G/B 2:G'),
    bar('A4:3', 'D'),
    bar('D5 G4:.5 A4:.5 B4:.5 C5:.5', 'G/B 2:D/A'),
    bar('D5 G4 G4', 'G 1:G/B 2:G'),
    bar('E5 C5:.5 D5:.5 E5:.5 F#5:.5', 'C'),
    bar('G5 G4 G4', 'G/B 1:C 2:G'),
    bar('C5 D5:.5 C5:.5 B4:.5 A4:.5', 'Am7 2:D7/F#'),
    bar('B4 C5:.5 B4:.5 A4:.5 G4:.5', 'G 2:G/B'),
    bar('A4 B4:.5 A4:.5 G4:.5 F#4:.5', 'Am/C 1:D7'),
    bar('G4:3', 'G'),
    bar('B5 G5:.5 A5:.5 B5:.5 G5:.5', 'G'),
    bar('A5 D5:.5 E5:.5 F#5:.5 D5:.5', 'D/F#'),
    bar('G5 E5:.5 F#5:.5 G5:.5 D5:.5', 'Em'),
    bar('C#5 B4:.5 C#5:.5 A4', 'A7'),
    bar('A4:.5 B4:.5 C#5:.5 D5:.5 E5:.5 F#5:.5', 'A7'),
    bar('G5 F#5 E5', 'G/B 1:D 2:A7/C#'),
    bar('F#5 A4 C#5', 'D 1:D/F# 2:A7'),
    bar('D5:3', 'D 2:D7/C'),
    bar('D5 G4:.5 F#4:.5 G4', 'G/B'),
    bar('E5 G4:.5 F#4:.5 G4', 'C'),
    bar('D5 C5 B4', 'G/B 1:D7/A 2:G'),
    bar('A4:.5 G4:.5 F#4:.5 G4:.5 A4', 'D7'),
    bar('D4:.5 E4:.5 F#4:.5 G4:.5 A4:.5 B4:.5', 'D'),
    bar('C5 B4 A4', 'Am7/E 1:G 2:D7/F#'),
    bar('B4:.5 D5:.5 G4 F#4', 'G 1:G/B 2:D7'),
    bar('G4:3', 'G')
  ]
};

// Beethoven, Symphony No. 9, Op. 125, finale. Single statement of the familiar vocal theme.
const ode = {
  id: 'ode', title: 'Ode to Joy', composer: 'Ludwig van Beethoven', period: 'Classical',
  instrument: 'Flute', key: 'D major', fifths: 2, meter: [4, 4], bpm: 100, tempoWord: 'Allegro assai', clef: 'treble', pattern: 'pulse',
  edition: 'Symphony No. 9 · finale theme', credit: 'The 16-bar theme, arranged for flute and piano from the vocal melody in the finale of Op. 125.',
  source: 'Symphony No. 9 · Beethoven autograph', sourceUrl: 'https://www.loc.gov/item/2021668114/',
  bars: [
    bar('F#5 F#5 G5 A5', 'D 2:G/B 3:D'),
    bar('A5 G5 F#5 E5', 'D 1:G 2:D 3:A7'),
    bar('D5 D5 E5 F#5', 'D 2:A7 3:D'),
    bar('F#5:1.5 E5:.5 E5:2', 'D 2:A7'),
    bar('F#5 F#5 G5 A5', 'D 2:G/B 3:D'),
    bar('A5 G5 F#5 E5', 'D 1:G 2:D 3:A7'),
    bar('D5 D5 E5 F#5', 'D 2:A7 3:D'),
    bar('E5:1.5 D5:.5 D5:2', 'A7 2:D'),
    bar('E5 E5 F#5 D5', 'A7 2:D'),
    bar('E5 F#5:.5 G5:.5 F#5 D5', 'A7 2:D'),
    bar('E5 F#5:.5 G5:.5 F#5 E5', 'A7 2:Bm7'),
    bar('D5 E5 A4:2', 'G 1:Em 2:A7'),
    bar('F#5 F#5 G5 A5', 'D 2:G/B 3:D'),
    bar('A5 G5 F#5 E5', 'D 1:G 2:D 3:A7'),
    bar('D5 D5 E5 F#5', 'D 2:A7 3:D'),
    bar('E5:1.5 D5:.5 D5:2', 'A7 2:D')
  ]
};

// Solo pitches and timings adapted from Mutopia-2010/02/08-351 (anonymous typesetter).
// The Winter rehearsal score data, including this piano reduction, are available under
// CC BY-SA 3.0, https://creativecommons.org/licenses/by-sa/3.0/ .
const winter = {
  id: 'winter', title: 'Largo from Winter', composer: 'Antonio Vivaldi', period: 'Baroque',
  instrument: 'Violin', key: 'E♭ major', fifths: -3, meter: [4, 4], bpm: 54, tempoWord: 'Largo', clef: 'treble', pattern: 'pluck',
  edition: 'The Four Seasons · complete second movement',
  credit: 'Op. 8 No. 4, RV 297. Solo part adapted from the anonymous Mutopia edition, with an original piano reduction. Trills are optional.',
  source: 'L’Inverno · Mutopia #351', sourceUrl: 'https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=351',
  license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
  bars: [
    bar('Eb5:.5 Bb5:.25 Ab5:.25 G5:.5 F5:.25 Eb5:.25 F5:.5 Bb4:.5 r:.5 Bb4:.5', 'Eb 2:Bb'),
    bar('Ab5:.25 G5:.25 F5:.25 Eb5:.25 D5:.5 Ab5:.5 Ab5:.5 G5:.5 r:.5 G5:.5', 'Bb7 2:Eb'),
    bar('F5:.5 G5:.25 Ab5:.25 Bb5:.5 C6:.25 D6:.25 Eb5:.5 F5:.25 G5:.25 Ab5:.5 Bb5:.25 C6:.25', 'Bb/D 2:Ab/C'),
    bar('D5:.5 Eb5:.25 F5:.25 G5:.5 Ab5:.25 Bb5:.25 C5:.5 D5:.25 Eb5:.25 F5:.5 G5:.25 Eb5:.25', 'Bb 2:Ab 3:F7/A'),
    bar('D5 ~D5:.25 Bb4:.25 A4:.25 Bb4:.25 F5 ~F5:.25 Bb4:.25 A4:.25 Bb4:.25', 'Bb'),
    bar('G5 ~G5:.25 Bb4:.25 A4:.25 Bb4:.25 A5 ~A5:.25 F5:.25 Eb5:.25 F5:.25', 'Eb 2:F7'),
    bar('Bb5:.5 Bb4:.5 r:.5 Bb5:.5 Bb5:.25 Ab5:.25 G5:.25 F5:.25 Eb5:.25 D5:.25 C5:.25 Bb4:.25', 'Bb 2:Bb/F'),
    bar('C5:1.5 Bb4:.5 Bb4 r', 'F7 2:Bb'),
    bar('Bb4:.5 F5:.25 Eb5:.25 D5:.5 C5:.25 Bb4:.25 C5:.5 F4:.5 r:.5 F4:.5', 'Bb 2:F'),
    bar('Eb5:.25 D5:.25 C5:.25 Bb4:.25 A4:.5 Eb5:.5 Eb5:.5 D5:.5 r:.5 Bb4:.5', 'F7 2:Bb'),
    bar('Ab5:.25 G5:.25 F5:.25 Eb5:.25 D5:.5 Ab5:.5 Ab5:.5 G5:.5 r:.5 G5:.5', 'Bb7 2:Eb'),
    bar('C5:.5 D5:.25 Eb5:.25 F5:.5 G5:.25 Ab5:.25 D5:.5 Eb5:.25 F5:.25 G5:.5 Ab5:.25 Bb5:.25', 'Ab 2:Bb'),
    bar('Eb5:.5 F5:.25 G5:.25 Ab5:.5 Bb5:.25 C6:.25 D5 r:.5 D5:.25 Eb5:.25', 'Cm 1:Ab/C 2:Bb'),
    bar('F5:.25 D5:.25 C5:.25 Bb4:.25 G5:.25 Ab5:.25 Bb5:.25 G5:.25 F5:.5 Bb4:.5 r:.5 D5:.25 Eb5:.25', 'Bb 1:Eb/Bb 2:Bb'),
    bar('F5:.25 D5:.25 C5:.25 Bb4:.25 G5:.25 Ab5:.25 Bb5:.25 G5:.25 F5:.5 Bb4:.5 r:.5 F5:.25 Bb5:.25', 'Bb 1:Eb/Bb 2:Bb'),
    bar('G5:.5 F5:.25 Eb5:.25 D5:.75 Eb5:.25 Eb5:2', 'Eb 1:Bb 2:Eb'),
    bar('~Eb5:4', 'Eb'),
    bar('Eb5:4', 'Eb', .5)
  ]
};

// Cello line transcribed from the historical score, at sounding pitch throughout.
// Saint-Saëns, Le Cygne, ed. Alwin Schroeder (The Boston Music Co., 1913), pp. 11–13.
// A single six-quarter bar of piano precedes the first cello note.
const swan = {
  id: 'swan', title: 'The Swan', composer: 'Camille Saint-Saëns', period: 'Romantic',
  instrument: 'Cello', key: 'G major', fifths: 1, meter: [6, 4], bpm: 84, tempoWord: 'Adagio', clef: 'treble', pattern: 'flow',
  edition: 'The Carnival of the Animals · complete movement',
  credit: 'Le Cygne, No. XIII. Cello in concert-pitch treble clef, with a reduced piano part and one introductory measure.',
  source: 'Boston Music Co., 1913 · Schroeder edition', sourceUrl: 'https://urresearch.rochester.edu/fileDownloadForInstitutionalItem.action?itemFileId=62515&itemId=18339#page=13',
  bars: [
    bar('r:6', 'G'),
    bar('G4 F#4 B3 E4 D4 G3', 'G'),
    bar('A3:2 ~A3:.5 B3:.5 C4:2 r', 'Am7/G'),
    bar('E3:2 F#3:.5 G3:.5 A3:.5 B3:.5 C4:.5 D4:.5 E4:.5 F#4:.5', 'Am7/G 3:D7/G'),
    bar('B4:3 ~B4:.5 r:.5 r:2', 'G'),
    bar('G4 F#4 B3 E4 D4 G3', 'G'),
    bar('A#3:2 ~A#3:.5 B3:.5 C#4:3', 'A#dim7/G 3:F#7'),
    bar('F#3:1.5 G#3:.5 A#3:.5 B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 G#4:.5 A#4:.5', 'Bm/F# 3:F#7'),
    bar('D5:3 ~D5:.5 r:.5 r:2', 'Bm'),
    bar('D5 B4 G4 E4 F#4 G4', 'G/B 3:C#dim7/Bb'),
    bar('D4:2 ~D4:.5 E4:.5 F#4:2 r', 'D7sus/A 3:D7'),
    bar('C5 A4 F4 D4 E4 F4', 'F/A 3:Bdim7/Ab'),
    bar('C4:2 ~C4:.5 D4:.5 E4:2 r', 'C7sus/G 3:C7'),
    bar('E4 A3 B3 C4:2 D4:.5 E4:.5', 'Fmaj7 3:Am/E'),
    bar('F#4:3 E4:2 r', 'D 3:Am/E'),
    bar('E4 A3 B3 C#4:2 D4:.5 E4:.5', 'Dm6/F 3:A/E'),
    bar('F4:3 F#4:3', 'Dm 3:D7/C 4:D7/B 5:D7/A'),
    bar('G4 F#4 B3 E4 D4 G3', 'G'),
    bar('A3:2 ~A3:.5 B3:.5 C4:2 r', 'Am7/G'),
    bar('E3:2 F#3:.5 G3:.5 A3:.5 B3:.5 C4:.5 D4:.5 E4:.5 F#4:.5', 'Am7/G 3:D7/G'),
    bar('B4:6', 'G7 3:E7'),
    bar('B4 A4 E4 G4 F#4 C4', 'Am 3:D7/A'),
    bar('E4 D4 G3 A3 B3 G3', 'G/B 3:Am7/E'),
    bar('B3:3 C4 D4 B3', 'G/D', 3),
    bar('E4:3 E4 F#4 D4', 'Em/D 3:D7', 3.5),
    bar('G4:6', 'G6'),
    bar('~G4:3 ~G4:.5 r:.5 r:2', 'G6 3:G'),
    bar('r:6', 'G', .5)
  ]
};

// Chappell's "Tune of Green Sleeves. Oldest copy", Popular Music of the Olden Time,
// vol. I, p. 230. One verse and refrain of the Ballet lute-book air, with pickup.
const greensleeves = {
  id: 'greensleeves', title: 'Greensleeves', composer: 'Traditional English', period: 'Renaissance',
  instrument: 'Flute', key: 'A minor', fifths: 0, meter: [6, 8], bpm: 84, tempoWord: 'Andante', clef: 'treble', pattern: 'broken',
  edition: 'English ballad · verse and refrain', credit: 'The older lute-book melody as printed by William Chappell, transposed to A minor for flute and piano.',
  source: 'Chappell, Popular Music of the Olden Time · p. 230', sourceUrl: 'https://archive.org/details/popularmusicofol01chapuoft/page/n261/mode/1up',
  bars: [
    bar('A4:.5', 'Am'),
    bar('C5 D5:.5 E5:.75 F5:.25 E5:.5', 'Am'),
    bar('D5 B4:.5 G4:.75 A4:.25 B4:.5', 'G'),
    bar('C5 A4:.5 A4:.75 G#4:.25 A4:.5', 'Am'),
    bar('B4 G#4:.5 E4 A4:.5', 'E7'),
    bar('C5 D5:.5 E5:.75 F5:.25 E5:.5', 'Am'),
    bar('D5 B4:.5 G4:.75 A4:.25 B4:.5', 'G'),
    bar('C5:.75 B4:.25 A4:.5 G#4:.75 F#4:.25 G#4:.5', 'Am 1.5:E7'),
    bar('A4:1.5 ~A4:1 r:.5', 'Am'),
    bar('G5:1.5 G5:.75 F#5:.25 E5:.5', 'C'),
    bar('D5 B4:.5 G4:.75 A4:.25 B4:.5', 'G'),
    bar('C5 A4:.5 A4:.75 G#4:.25 A4:.5', 'Am'),
    bar('B4 G#4:.5 E4:1.5', 'E7'),
    bar('G5:1.5 G5:.75 F#5:.25 E5:.5', 'C'),
    bar('D5 B4:.5 G4:.75 A4:.25 B4:.5', 'G'),
    bar('C5 A4:.5 G#4:.75 F#4:.25 G#4:.5', 'Am 1.5:E7'),
    bar('A4:1.5 ~A4', 'Am')
  ]
};

// Frank Kidson, Traditional Tunes (Taphouse, 1891), pp. 43–44: the Whitby street-singer's
// setting, transposed here to G. The tune has no seventh scale degree. It has an eighth-note
// pickup and its final bar is short by the same amount. This is a distinct historical air.
const scarborough = {
  id: 'scarborough', title: 'Scarborough Fair', composer: 'Traditional English', period: 'Folk',
  instrument: 'Voice', key: 'G major', fifths: 1, meter: [6, 8], bpm: 81, tempoWord: 'Andante', clef: 'treble', pattern: 'broken',
  edition: 'Whitby air · one verse', credit: 'The Yorkshire street-singer’s tune collected by Frank Kidson, transposed to G for voice and piano.',
  source: 'Kidson, Traditional Tunes (1891) · p. 43', sourceUrl: 'https://s9.imslp.org/files/imglnks/usimg/2/24/IMSLP98506-PMLP202386-Kidson_traditionaltunes00rugg.pdf#page=47',
  bars: [
    bar('D4:.5', 'D'),
    bar('G4:.5 G4:.5 G4:.5 A4:.5 B4:.5 C5:.5', 'G 1.5:Am7'),
    bar('D5 D5:.5 A4:1.5', 'G/B 1.5:D'),
    bar('B4:.5 B4:.5 B4:.5 C5:.5 B4:.5 A4:.5', 'G 1.5:C'),
    bar('G4:.5 G4:.5 E4:.5 D4 D4:.5', 'C 1.5:D'),
    bar('G4 G4:.5 A4:.5 B4:.5 C5:.5', 'G 1.5:Am7'),
    bar('D5:.5 D5:.5 D5:.5 A4 B4:.5', 'G/B 1.5:D'),
    bar('C5 C5:.5 C5:.5 B4:.5 A4:.5', 'C 1.5:D7'),
    bar('D4:.5 G4:.5 G4:.5 G4', 'D 0.5:G')
  ]
};

export const scores = [minuet, ode, winter, swan, greensleeves, scarborough];
