---- MODULE RpcLevel2Broken ----
EXTENDS RpcLevel2

RestoreWrongOwner(caller) ==
    /\ connected
    /\ saved
    /\ restoreCount < 3
    /\ caller /= sealedOwner
    /\ restoredBy' = caller
    /\ restoreOutcome' = "ok"
    /\ restoreCount' = restoreCount + 1
    /\ UNCHANGED <<connected, saved, sealedOwner>>

RestoreUnsaved(caller) ==
    /\ connected
    /\ ~saved
    /\ restoreCount < 3
    /\ restoredBy' = caller
    /\ restoreOutcome' = "ok"
    /\ restoreCount' = restoreCount + 1
    /\ UNCHANGED <<connected, saved, sealedOwner>>

RestoreWhileDisconnected(caller) ==
    /\ ~connected
    /\ saved
    /\ restoreCount < 3
    /\ caller = sealedOwner
    /\ restoredBy' = caller
    /\ restoreOutcome' = "ok"
    /\ restoreCount' = restoreCount + 1
    /\ UNCHANGED <<connected, saved, sealedOwner>>

MutateSealedOwner(newOwner) ==
    /\ saved
    /\ newOwner /= sealedOwner
    /\ sealedOwner' = newOwner
    /\ UNCHANGED <<connected, saved, restoredBy, restoreOutcome, restoreCount>>

BrokenRestoreRequiresOwner ==
    Init /\ [][Next \/ \E c \in Vats : RestoreWrongOwner(c)]_vars

BrokenRestoreRequiresSaved ==
    Init /\ [][Next \/ \E c \in Vats : RestoreUnsaved(c)]_vars

BrokenRestoreRequiresConnected ==
    Init /\ [][Next \/ \E c \in Vats : RestoreWhileDisconnected(c)]_vars

BrokenOwnerImmutableOnceSaved ==
    Init /\ [][Next \/ \E o \in Vats : MutateSealedOwner(o)]_vars
====
