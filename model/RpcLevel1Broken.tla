---- MODULE RpcLevel1Broken ----
EXTENDS RpcLevel1

UnderflowRelease(c) ==
    /\ ~closed
    /\ expRef[c] = 0
    /\ expRef' = [expRef EXCEPT ![c] = -1]
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, impLocal, impRemote, embargo, pipeInFlight, directOutOfOrder, doubleRelease, closed>>

LateReturnDoubleRelease(q) ==
    /\ ~closed
    /\ qState[q] = "canceled"
    /\ aExportCap[q] /= "none"
    /\ doubleRelease' = TRUE
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, directOutOfOrder, closed>>

FinishForgotRelease(q) ==
    /\ ~closed
    /\ qState[q] = "returned"
    /\ aFinish[q] = "none"
    /\ aState[q] = "done"
    /\ qState' = [qState EXCEPT ![q] = "finished"]
    /\ aFinish' = [aFinish EXCEPT ![q] = "keep"]
    /\ aState' = [aState EXCEPT ![q] = "finalized"]
    /\ UNCHANGED <<qOnlyPipe, aExportCap, expRef, impLocal, impRemote, embargo, pipeInFlight, directOutOfOrder, doubleRelease, closed>>

CloseWhileLeaking ==
    /\ ~closed
    /\ \E c \in Caps : expRef[c] > 0
    /\ closed' = TRUE
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, directOutOfOrder, doubleRelease>>

DirectBypassesEmbargo ==
    /\ ~closed
    /\ embargo = "active"
    /\ pipeInFlight > 0
    /\ directOutOfOrder' = TRUE
    /\ UNCHANGED <<qState, qOnlyPipe, aState, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, doubleRelease, closed>>

ReopenFinalizedAnswer(q) ==
    /\ ~closed
    /\ aState[q] = "finalized"
    /\ aState' = [aState EXCEPT ![q] = "running"]
    /\ UNCHANGED <<qState, qOnlyPipe, aExportCap, aFinish, expRef, impLocal, impRemote, embargo, pipeInFlight, directOutOfOrder, doubleRelease, closed>>

BrokenRefCountNonNegative ==
    Init /\ [][Next \/ \E c \in Caps : UnderflowRelease(c)]_vars

BrokenNoDoubleRelease ==
    Init /\ [][Next \/ \E q \in Questions : LateReturnDoubleRelease(q)]_vars

BrokenExportConservation ==
    Init /\ [][Next \/ \E q \in Questions : FinishForgotRelease(q)]_vars

BrokenNoLeakedTablesOnClose ==
    Init /\ [][Next \/ CloseWhileLeaking]_vars

BrokenEOrderPreserved ==
    Init /\ [][Next \/ DirectBypassesEmbargo]_vars

BrokenFinalizedAnswerNeverReopens ==
    Init /\ [][Next \/ \E q \in Questions : ReopenFinalizedAnswer(q)]_vars
====
