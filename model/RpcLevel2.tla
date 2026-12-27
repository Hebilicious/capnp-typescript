---- MODULE RpcLevel2 ----
EXTENDS Naturals

CONSTANTS Vats

VARIABLES
    connected,
    saved,
    sealedOwner,
    restoredBy,
    restoreOutcome,
    restoreCount

vars == <<connected, saved, sealedOwner, restoredBy, restoreOutcome, restoreCount>>

Init ==
    /\ connected = TRUE
    /\ saved = FALSE
    /\ sealedOwner = "none"
    /\ restoredBy = "none"
    /\ restoreOutcome = "none"
    /\ restoreCount = 0

Save(owner) ==
    /\ connected
    /\ ~saved
    /\ sealedOwner = "none"
    /\ saved' = TRUE
    /\ sealedOwner' = owner
    /\ UNCHANGED <<connected, restoredBy, restoreOutcome, restoreCount>>

Disconnect ==
    /\ connected
    /\ connected' = FALSE
    /\ UNCHANGED <<saved, sealedOwner, restoredBy, restoreOutcome, restoreCount>>

Reconnect ==
    /\ ~connected
    /\ connected' = TRUE
    /\ UNCHANGED <<saved, sealedOwner, restoredBy, restoreOutcome, restoreCount>>

Restore(caller) ==
    /\ connected
    /\ restoreCount < 3
    /\ restoreCount' = restoreCount + 1
    /\ IF saved /\ caller = sealedOwner THEN
           /\ restoredBy' = caller
           /\ restoreOutcome' = "ok"
       ELSE
           /\ restoredBy' = "none"
           /\ restoreOutcome' = "rejected"
    /\ UNCHANGED <<connected, saved, sealedOwner>>

Revoke ==
    /\ saved
    /\ saved' = FALSE
    /\ UNCHANGED <<connected, sealedOwner, restoredBy, restoreOutcome, restoreCount>>

Next ==
    \/ \E o \in Vats : Save(o)
    \/ Disconnect
    \/ Reconnect
    \/ \E c \in Vats : Restore(c)
    \/ Revoke

Spec == Init /\ [][Next]_vars

RestoreRequiresOwner ==
    restoreOutcome = "ok" => (restoredBy = sealedOwner /\ sealedOwner /= "none")

RestoreRequiresSaved ==
    [][(restoreCount' > restoreCount /\ restoreOutcome' = "ok") => saved]_vars

RestoreRequiresConnected ==
    [][(restoreCount' > restoreCount) => connected]_vars

OwnerImmutableOnceSaved ==
    [][(saved /\ saved') => sealedOwner' = sealedOwner]_vars
====
