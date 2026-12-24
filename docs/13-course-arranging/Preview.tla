---- MODULE Preview ----
\* A and B are the smallest batch in which successful compiles can overtake
\* one another. A was requested first, B last. No calls from other turns.
CONSTANT FilterByCall
VARIABLES issued, done, shown

Init == /\ issued = {} /\ done = {} /\ shown = "none"
StartA == /\ issued = {} /\ issued' = {"A"} /\ UNCHANGED <<done, shown>>
StartB == /\ issued = {"A"} /\ issued' = {"A", "B"} /\ UNCHANGED <<done, shown>>

\* pi-agent-core prepares the whole batch before dispatching the requests.
\* main.ts installCompileArtifactPreview paints every successful end event.
Finish(c) ==
    /\ issued = {"A", "B"} /\ c \in issued \ done
    /\ done' = done \cup {c}
    /\ shown' = IF FilterByCall /\ c # "B" THEN shown ELSE c
    /\ UNCHANGED issued
Next == StartA \/ StartB \/ Finish("A") \/ Finish("B")

\* Proposed UI policy for a single preview, with latest call B as default.
LatestRemains == "B" \in done => shown = "B"
====
