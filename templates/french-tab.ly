\version "2.24.0"
\include "../instruments/baroque-lute-13.ily"

% ============================================
% French Letter Tablature Template
% Uses the same rhythm and bass layout as generated arrangements.
% 13-Course Baroque Lute, d-minor accord
% ============================================

% Placeholder variables — the agent replaces these with actual music
rhythm = { s1 }
music = { a4 d' f a, }

\score {
  <<
    % Staff 1: Rhythm flags above tablature
    \new RhythmicStaff \with {
      \override StaffSymbol.line-count = 0
      \remove "Time_signature_engraver"
      \remove "Clef_engraver"
      \luteRhythmStaff
    } {
      \new Voice \with { \remove "Note_performer" } {
        \autoBeamOff \rhythm
      }
    }

    % Staff 2: French letter tablature supplies the sounding pitches.
    \new TabStaff \with {
      tablatureFormat = \luteTabFormat
      stringTunings = \luteStringTunings
      additionalBassStrings = \luteDiapasons
      tabStaffLineLayoutFunction = \luteLineLayout
      \luteFrenchStaff
    } { \music \luteEnd }
  >>
  \layout { }
  \midi { \tempo 4 = 72 }
}
