---- MODULE RpcLevel1 ----
EXTENDS Integers

CONSTANTS Questions, Caps

VARIABLES
    qState,
    qOnlyPipe,
    aState,
    aExportCap,
    aFinish,
    expRef,
    impLocal,
    impRemote,
    embargo,
    pipeInFlight,
    directAfterEmbargo,
    doubleRelease,
    closed

vars == <<
    qState, qOnlyPipe, aState, aExportCap, aFinish,
    expRef, impLocal, impRemote,
    embargo, pipeInFlight, directAfterEmbargo, doubleRelease, closed
>>

Init ==
    /\ qState = [q \in Questions |-> "unused"]
    /\ qOnlyPipe = [q \in Questions |-> FALSE]
    /\ aState = [q \in Questions |-> "unused"]
    /\ aExportCap = [q \in Questions |-> "none"]
    /\ aFinish = [q \in Questions |-> "none"]
    /\ expRef = [c \in Caps |-> 0]
    /\ impLocal = [c \in Caps |-> 0]
    /\ impRemote = [c \in Caps |-> 0]
    /\ embargo = "none"
    /\ pipeInFlight = 0
    /\ directAfterEmbargo = FALSE
    /\ doubleRelease = FALSE
    /\ closed = FALSE

AnswerHeldForCap(q, c) ==
    IF aExportCap[q] /= c THEN 0
    ELSE IF aState[q] = "done" THEN
        IF qState[q] = "returned" THEN 1 ELSE 2
    ELSE IF aState[q] = "finalized" /\ aFinish[q] = "keep" /\ qState[q] = "pending" THEN 1
    ELSE 0

SumAnswerHeld(c) ==
    LET RECURSIVE SumSet(_)
        SumSet(S) ==
            IF S = {} THEN 0
            ELSE LET q == CHOOSE x \in S : TRUE
                 IN AnswerHeldForCap(q, c) + SumSet(S \ {q})
    IN SumSet(Questions)

SendCall(q, onlyPipe) ==
    /\ ~closed
    /\ qState[q] = "unused"
    /\ aState[q] = "unused"
    /\ qState' = [qState EXCEPT ![q] = "pending"]
    /\ qOnlyPipe' = [qOnlyPipe EXCEPT ![q] = onlyPipe]
    /\ aState' = [aState EXCEPT ![q] = "running"]
    /\ UNCHANGED <<aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, directAfterEmbargo, doubleRelease, closed>>

ServerReturn(q, c) ==
    /\ ~closed
    /\ aState[q] \in {"running", "aborted"}
    /\ aExportCap[q] = "none"
    /\ aExportCap' = [aExportCap EXCEPT ![q] = c]
    /\ IF aFinish[q] = "release" THEN
           /\ aState' = [aState EXCEPT ![q] = "finalized"]
           /\ UNCHANGED expRef
       ELSE IF aFinish[q] = "keep" THEN
           /\ aState' = [aState EXCEPT ![q] = "finalized"]
           /\ expRef' = [expRef EXCEPT ![c] = @ + 1]
       ELSE
           /\ aState' = [aState EXCEPT ![q] = "done"]
           /\ expRef' = [expRef EXCEPT ![c] = @ + 2]
    /\ UNCHANGED <<qState, qOnlyPipe, aFinish, impLocal, impRemote, embargo, pipeInFlight, directAfterEmbargo, doubleRelease, closed>>

ClientReceiveReturn(q) ==
    /\ ~closed
    /\ aExportCap[q] /= "none"
    /\ aState[q] \in {"done", "finalized"}
    /\ LET c == aExportCap[q] IN
       IF qState[q] = "pending" THEN
           IF qOnlyPipe[q] THEN
               /\ qState' = [qState EXCEPT ![q] = "canceled"]
               /\ aFinish' = [aFinish EXCEPT ![q] = "release"]
               /\ IF aState[q] = "done" THEN
                      /\ aState' = [aState EXCEPT ![q] = "finalized"]
                      /\ expRef' = [expRef EXCEPT ![c] = @ - 2]
                  ELSE
                      /\ UNCHANGED <<aState, expRef>>
               /\ UNCHANGED <<impLocal, impRemote>>
           ELSE
               /\ qState' = [qState EXCEPT ![q] = "returned"]
               /\ impLocal' = [impLocal EXCEPT ![c] = @ + 1]
               /\ impRemote' = [impRemote EXCEPT ![c] = @ + 1]
               /\ UNCHANGED <<aState, aFinish, expRef>>
       ELSE IF qState[q] = "canceled" THEN
           /\ UNCHANGED <<qState, aState, aFinish, expRef, impLocal, impRemote>>
       ELSE
           FALSE
    /\ UNCHANGED <<qOnlyPipe, aExportCap, embargo, pipeInFlight, directAfterEmbargo, doubleRelease, closed>>

ClientFinishKeep(q) ==
    /\ ~closed
    /\ qState[q] = "returned"
    /\ aFinish[q] = "none"
    /\ qState' = [qState EXCEPT ![q] = "finished"]
    /\ aFinish' = [aFinish EXCEPT ![q] = "keep"]
    /\ IF aState[q] = "done" THEN
           /\ aState' = [aState EXCEPT ![q] = "finalized"]
           /\ IF aExportCap[q] /= "none" THEN
                  expRef' = [expRef EXCEPT ![aExportCap[q]] = @ - 1]
              ELSE
                  UNCHANGED expRef
       ELSE
           /\ UNCHANGED <<aState, expRef>>
    /\ UNCHANGED <<qOnlyPipe, aExportCap, impLocal, impRemote, embargo, pipeInFlight, directAfterEmbargo, doubleRelease, closed>>

ClientCancel(q) ==
    /\ ~closed
    /\ qState[q] = "pending"
    /\ aFinish[q] = "none"
    /\ qState' = [qState EXCEPT ![q] = "canceled"]
    /\ aFinish' = [aFinish EXCEPT ![q] = "release"]
    /\ IF aState[q] = "running" THEN
           /\ aState' = [aState EXCEPT ![q] = "aborted"]
           /\ UNCHANGED expRef
       ELSE IF aState[q] = "done" THEN
           /\ aState' = [aState EXCEPT ![q] = "finalized"]
           /\ IF aExportCap[q] /= "none" THEN
                  IF expRef[aExportCap[q]] >= 2 THEN
                      expRef' = [expRef EXCEPT ![aExportCap[q]] = @ - 2]
                  ELSE
                      UNCHANGED expRef
              ELSE
                  UNCHANGED expRef
       ELSE
           /\ UNCHANGED <<aState, expRef>>
    /\ UNCHANGED <<qOnlyPipe, aExportCap, impLocal, impRemote, embargo, pipeInFlight, directAfterEmbargo, doubleRelease, closed>>

ClientReleaseImport(c) ==
    /\ ~closed
    /\ impLocal[c] > 0
    /\ impLocal' = [impLocal EXCEPT ![c] = @ - 1]
    /\ IF impLocal[c] = 1 THEN
           /\ IF expRef[c] >= impRemote[c] THEN
                  /\ expRef' = [expRef EXCEPT ![c] = @ - impRemote[c]]
                  /\ UNCHANGED doubleRelease
              ELSE
                  /\ doubleRelease' = TRUE
                  /\ UNCHANGED expRef
           /\ impRemote' = [impRemote EXCEPT ![c] = 0]
       ELSE
           /\ UNCHANGED <<expRef, impRemote, doubleRelease>>
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, embargo, pipeInFlight, directAfterEmbargo, closed>>

SendPipelined ==
    /\ ~closed
    /\ embargo = "none"
    /\ pipeInFlight < 2
    /\ pipeInFlight' = pipeInFlight + 1
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, directAfterEmbargo, doubleRelease, closed>>

DeliverPipelined ==
    /\ ~closed
    /\ pipeInFlight > 0
    /\ pipeInFlight' = pipeInFlight - 1
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, directAfterEmbargo, doubleRelease, closed>>

StartEmbargo ==
    /\ ~closed
    /\ embargo = "none"
    /\ pipeInFlight > 0
    /\ embargo' = "active"
    /\ directAfterEmbargo' = FALSE
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, pipeInFlight, doubleRelease, closed>>

LiftEmbargo ==
    /\ ~closed
    /\ embargo = "active"
    /\ pipeInFlight = 0
    /\ embargo' = "lifted"
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, pipeInFlight, directAfterEmbargo, doubleRelease, closed>>

ExecuteDirect ==
    /\ ~closed
    /\ embargo /= "active"
    /\ directAfterEmbargo' = (embargo = "lifted")
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, doubleRelease, closed>>

CleanClose ==
    /\ ~closed
    /\ \A q \in Questions : qState[q] \in {"unused", "finished", "canceled"} /\ aState[q] \in {"unused", "finalized"}
    /\ \A c \in Caps : impLocal[c] = 0 /\ impRemote[c] = 0
    /\ embargo /= "active"
    /\ pipeInFlight = 0
    /\ closed' = TRUE
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, directAfterEmbargo, doubleRelease>>

Next ==
    \/ \E q \in Questions : \E onlyPipe \in BOOLEAN : SendCall(q, onlyPipe)
    \/ \E q \in Questions : \E c \in Caps : ServerReturn(q, c)
    \/ \E q \in Questions : ClientReceiveReturn(q)
    \/ \E q \in Questions : ClientFinishKeep(q)
    \/ \E q \in Questions : ClientCancel(q)
    \/ \E c \in Caps : ClientReleaseImport(c)
    \/ SendPipelined
    \/ DeliverPipelined
    \/ StartEmbargo
    \/ LiftEmbargo
    \/ ExecuteDirect
    \/ CleanClose

Spec == Init /\ [][Next]_vars

RefCountNonNegative ==
    \A c \in Caps : expRef[c] >= 0 /\ impLocal[c] >= 0 /\ impRemote[c] >= 0

NoDoubleRelease == ~doubleRelease

ExportConservation ==
    \A c \in Caps : expRef[c] = impRemote[c] + SumAnswerHeld(c)

NoLeakedTablesOnClose ==
    closed =>
        /\ \A c \in Caps : expRef[c] = 0 /\ impLocal[c] = 0 /\ impRemote[c] = 0
        /\ \A q \in Questions : aState[q] \in {"unused", "finalized"}

EOrderPreserved ==
    directAfterEmbargo => (embargo /= "active" /\ pipeInFlight = 0)

FinalizedAnswerNeverReopens ==
    [][\A q \in Questions : aState[q] = "finalized" => aState'[q] = "finalized"]_vars
====
