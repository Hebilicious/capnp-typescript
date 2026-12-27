---- MODULE RpcLevel2 ----
CONSTANTS Vats

VARIABLES
    connected,
    saved,
    sealedOwner,
    restoredBy,
    restoreOutcome

vars == <<connected, saved, sealedOwner, restoredBy, restoreOutcome>>

Init ==
    /\ connected = TRUE
    /\ saved = FALSE
    /\ sealedOwner = "none"
    /\ restoredBy = "none"
    /\ restoreOutcome = "none"

Save(owner) ==
    /\ connected
    /\ ~saved
    /\ sealedOwner = "none"
    /\ saved' = TRUE
    /\ sealedOwner' = owner
    /\ UNCHANGED <<connected, restoredBy, restoreOutcome>>

Disconnect ==
    /\ connected
    /\ connected' = FALSE
    /\ UNCHANGED <<saved, sealedOwner, restoredBy, restoreOutcome>>

Reconnect ==
    /\ ~connected
    /\ connected' = TRUE
    /\ UNCHANGED <<saved, sealedOwner, restoredBy, restoreOutcome>>

Restore(caller) ==
    /\ connected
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
    /\ UNCHANGED <<connected, sealedOwner, restoredBy, restoreOutcome>>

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
    [][(restoreOutcome' = "ok" /\ restoreOutcome /= "ok") => saved]_vars

RestoreRequiresConnected ==
    [][(restoreOutcome' /= restoreOutcome) => connected]_vars

OwnerImmutableOnceSaved ==
    [][(saved /\ saved') => sealedOwner' = sealedOwner]_vars
====
