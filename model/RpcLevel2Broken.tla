---- MODULE RpcLevel2Broken ----
EXTENDS RpcLevel2

RestoreWrongOwner(caller) ==
    /\ connected
    /\ saved
    /\ caller /= sealedOwner
    /\ restoredBy' = caller
    /\ restoreOutcome' = "ok"
    /\ UNCHANGED <<connected, saved, sealedOwner>>

RestoreUnsaved(caller) ==
    /\ connected
    /\ ~saved
    /\ restoredBy' = caller
    /\ restoreOutcome' = "ok"
    /\ UNCHANGED <<connected, saved, sealedOwner>>

RestoreWhileDisconnected(caller) ==
    /\ ~connected
    /\ saved
    /\ caller = sealedOwner
    /\ restoredBy' = caller
    /\ restoreOutcome' = "ok"
    /\ UNCHANGED <<connected, saved, sealedOwner>>

MutateSealedOwner(newOwner) ==
    /\ saved
    /\ newOwner /= sealedOwner
    /\ sealedOwner' = newOwner
    /\ UNCHANGED <<connected, saved, restoredBy, restoreOutcome>>

BrokenRestoreRequiresOwner ==
    Init /\ [][Next \/ \E c \in Vats : RestoreWrongOwner(c)]_vars

BrokenRestoreRequiresSaved ==
    Init /\ [][Next \/ \E c \in Vats : RestoreUnsaved(c)]_vars

BrokenRestoreRequiresConnected ==
    Init /\ [][Next \/ \E c \in Vats : RestoreWhileDisconnected(c)]_vars

BrokenOwnerImmutableOnceSaved ==
    Init /\ [][Next \/ \E o \in Vats : MutateSealedOwner(o)]_vars
====
