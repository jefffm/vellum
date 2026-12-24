\version "2.24.0"

% 13-Course Baroque Lute (d-minor) — accord ordinaire
% Six staff lines, seven diapasons. Courses 7-11 can also be stopped.
% \stringTuning reads each group from the highest course number down.

luteStringTunings = \stringTuning <a, d f a d' f'>

% Diapasons — default d-minor accord
luteDiapasons = \stringTuning <a,, bes,, c, d, ees, f, g,>

#(define lute-diapason-labels
   #("a" "/a" "//a" "///a" "4" "5" "?"))

#(define (historical-lute-tablature-format context string-number fret-number)
   (if (and (zero? fret-number) (> string-number 6) (<= string-number 13))
       (make-bold-markup
        (make-simple-markup
         (vector-ref lute-diapason-labels (- string-number 7))))
       (fret-letter-tablature-format context string-number fret-number)))

luteTabFormat = #historical-lute-tablature-format

% LilyPond puts every bass on the same row. Stack simultaneous basses
% one staff space apart (positions are measured in half-spaces).
luteLineLayout =
#(lambda (ctx course)
   (let* ((lines (length (ly:context-property ctx 'stringTunings)))
          (notes (ly:context-property ctx 'stringFretFingerList '()))
          (above (filter (lambda (pos) (and (car pos) (< lines (car pos) course))) notes)))
     (- (tablature-position-on-lines ctx course) (* 2 (length above)))))

% TabVoice omits LilyPond's usual fingering engravers. Keep each finger
% beside its own course even when notes in a chord change vertical order.
#(define ((lute-fingers fingers) ctx course fret)
   (let* ((glyph (historical-lute-tablature-format ctx course fret))
          (pair (assv course fingers))
          (finger (lambda (label)
                    (make-translate-scaled-markup '(0 . -0.3)
                      (make-override-markup '(font-series . medium)
                        (make-fontsize-markup -2 label))))))
     (if pair
         (make-concat-markup
           (list (finger (cadr pair))
                 (make-hspace-markup 0.35)
                 glyph
                 (make-hspace-markup 0.35)
                 (finger (make-italic-markup (caddr pair)))))
         glyph)))

% Reserve space for action cues below the bass courses.
luteActionLayout = {
  \override TextScript.stencil = #ly:text-interface::print
  \override TextScript.self-alignment-X = #CENTER
  \override TextScript.parent-alignment-X = #CENTER
  \textLengthOn
}

#(define (lute-actions cues)
   (make-fontsize-markup -3
     (make-override-markup '(baseline-skip . 1.8)
       (make-center-column-markup cues))))
