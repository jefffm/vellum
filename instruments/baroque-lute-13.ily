\version "2.24.0"

% Six ruled courses, followed by the seven retunable basses.
% \stringTuning takes the pitches in reverse course order.
luteStringTunings = \stringTuning <a, d f a d' f'>
luteDiapasons = \stringTuning <a,, bes,, c, d, ees, f, g,>

% Use a continuous page in the SVG preview (one document with stable
% event IDs), and let the print backend break pages between systems.
\paper {
  page-breaking = #(if (eq? (ly:get-option 'backend) 'svg)
                       ly:one-page-breaking ly:optimal-breaking)
  top-margin = 12\mm
  bottom-margin = 12\mm
  left-margin = 15\mm
  right-margin = 15\mm
  indent = 0
  ragged-last-bottom = ##t
  markup-system-spacing.padding = 3
  system-system-spacing.padding = 3
  system-system-spacing.basic-distance = 20
  bookTitleMarkup = \markup {
    \override #'(baseline-skip . 3.2)
    \column {
      \fill-line { \fontsize #6 \override #'(baseline-skip . 5) \wordwrap-field #'header:title }
      \fill-line { \italic \wordwrap-field #'header:composer }
      \vspace #0.6
      \fill-line { \small \fromproperty #'header:subtitle }
    }
  }
  oddHeaderMarkup = \markup \unless \on-first-page-of-part
    \fill-line { \small \italic \fromproperty #'header:title \fromproperty #'page:page-number-string }
  evenHeaderMarkup = \markup \unless \on-first-page-of-part
    \fill-line { \fromproperty #'page:page-number-string \small \italic \fromproperty #'header:title }
  oddFooterMarkup = ##f
  evenFooterMarkup = ##f
}

% The lower courses need unambiguous signs, also for stopped basses
% (e.g. 4b = first fret, course 11). The last sign is an edition choice.
#(define ((lute-format thirteenth) ctx course fret)
   (let* ((letter (string (integer->char (+ fret (char->integer #\a)))))
          (label (cond ((<= course 6) letter)
                       ((<= course 10) (string-append (make-string (- course 7) #\/) letter))
                       ((= course 13) thirteenth)
                       (else (string-append (number->string (- course 7))
                                            (if (zero? fret) "" letter))))))
     (make-translate-scaled-markup '(0 . -0.5)
       (if (and (> course 10) (zero? fret))
           label
           (make-italic-markup label)))))

luteTabFormat = #(lute-format "13")

% LilyPond normally puts every bass on one row. Stack only the
% sounding basses below course 6, in course order, one space apart.
luteLineLayout =
#(lambda (ctx course)
   (let* ((lines (length (ly:context-property ctx 'stringTunings)))
          (notes (ly:context-property ctx 'stringFretFingerList '()))
          (above (filter (lambda (pos) (and (car pos) (< lines (car pos) course))) notes)))
     (- (tablature-position-on-lines ctx course) (* 2 (length above)))))

% Keep both hands attached to their course, even in reordered chords.
#(define ((lute-fingers format-fret fingers) ctx course fret)
   (let* ((glyph (format-fret ctx course fret))
          (pair (assv course fingers))
          (finger (lambda (label rise)
                    (make-translate-scaled-markup (cons 0 rise)
                      (make-override-markup '(font-series . medium)
                        (make-fontsize-markup -3 label))))))
     (if pair
         (make-put-adjacent-markup X RIGHT
           (make-put-adjacent-markup X LEFT
             (make-pad-x-markup 0.45 glyph)
             (finger (cadr pair) 0))
           (finger (make-italic-markup (caddr pair)) -0.5))
         glyph)))

% Rhythm signs. A whole note is an open diamond, a half is a plain
% stroke and each halving adds a pennant. Coordinates are staff spaces.
#(define (lute-rhythm-sign grob)
   ;; The normal head's duration-log stops at quarter notes. Read the
   ;; actual written duration, as a stem would, including short values.
   (let* ((duration (stem::calc-duration-log grob))
          (flags (- duration 1))
          (height (max 2.1 (+ 0.7 (* 0.62 flags))))
          (pennant (make-path-stencil
                     '(moveto 0 0 curveto 0.54 -0.04 1.08 -0.29 0.89 -0.94
                       curveto 0.83 -0.52 0.34 -0.45 0 -0.38 closepath)
                     0.04 1 1 #t)))
     (if (zero? duration)
         (make-path-stencil
           '(moveto 0 0 lineto 0.52 0.8 lineto 0 1.6 lineto -0.52 0.8 closepath)
           0.15 1 1 #f)
         (apply ly:stencil-add
           (make-line-stencil 0.15 0 0 0 height)
           (map (lambda (i)
                  (ly:stencil-translate-axis pennant (- height (* i 0.62)) Y))
                (iota flags))))))

luteRhythmStaff = \with {
  \remove "Bar_engraver"
  \override NoteHead.stencil = #lute-rhythm-sign
  \override NoteHead.output-attributes = #'((class . "lute-rhythm"))
  % Match TabNoteHead.details.head-offset.
  \override NoteHead.X-offset = #3/5
  \override Stem.stencil = ##f
  \override Flag.stencil = ##f
  \override VerticalAxisGroup.staff-staff-spacing =
    #'((basic-distance . 7) (minimum-distance . 6) (padding . 0.8) (stretchability . 0))
}

luteFrenchStaff = \with {
  \override StaffSymbol.thickness = #0.65
  \override StaffSymbol.staff-space = #1.9
  \override TabNoteHead.font-size = #0
  \override TabNoteHead.extra-spacing-width = #'(-0.5 . 0.5)
  \override Clef.stencil = ##f
  \override TimeSignature.stencil = #ly:time-signature::print
  \override Script.stencil = #ly:script-interface::print
}

\layout {
  \context {
    \Score
    \omit SystemStartBar
  }
}

luteEnd = \bar "|."

luteActionLayout = {
  \override TextScript.stencil = #ly:text-interface::print
  \override TextScript.self-alignment-X = #CENTER
  \override TextScript.parent-alignment-X = #CENTER
  \override TextScript.staff-padding = #1
  \override TextScript.extra-spacing-width = #'(-0.5 . 0.5)
  \textLengthOn
}

#(define (lute-actions cues)
   (make-fontsize-markup -3
     (make-override-markup '(baseline-skip . 1.8)
       (make-center-column-markup cues))))
