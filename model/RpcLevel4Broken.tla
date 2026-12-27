---- MODULE RpcLevel4Broken ----
EXTENDS RpcLevel4

AcceptInvalidPart ==
    /\ outcome = "pending"
    /\ invalidAccepted' = TRUE
    /\ UNCHANGED <<buckets, partTarget, provisionTarget, outcome>>

SucceedAcrossDifferentTargets ==
    /\ outcome = "pending"
    /\ \A p \in PartNums : partTarget[p] /= "none"
    /\ ~(\E t \in Targets : \A p \in PartNums : partTarget[p] = t)
    /\ outcome' = "succeeded"
    /\ buckets' = [t \in Targets |-> {}]
    /\ UNCHANGED <<partTarget, provisionTarget, invalidAccepted>>

ProvisionWithPartialBucket(t) ==
    /\ outcome = "pending"
    /\ buckets[t] /= {}
    /\ buckets[t] /= PartNums
    /\ provisionTarget' = t
    /\ buckets' = [buckets EXCEPT ![t] = {}]
    /\ UNCHANGED <<partTarget, outcome, invalidAccepted>>

LeakBucketOnComplete(p, t) ==
    /\ outcome = "pending"
    /\ partTarget[p] = "none"
    /\ buckets[t] \cup {p} = PartNums
    /\ partTarget' = [partTarget EXCEPT ![p] = t]
    /\ provisionTarget' = t
    /\ buckets' = [buckets EXCEPT ![t] = PartNums]
    /\ UNCHANGED <<outcome, invalidAccepted>>

RevertOutcome ==
    /\ outcome = "succeeded"
    /\ outcome' = "failed"
    /\ UNCHANGED <<buckets, partTarget, provisionTarget, invalidAccepted>>

BrokenValidPartsOnly ==
    Init /\ [][Next \/ AcceptInvalidPart]_vars

BrokenEquivalenceSoundness ==
    Init /\ [][Next \/ SucceedAcrossDifferentTargets]_vars

BrokenProvisionRequiresAllPartsOnSameTarget ==
    Init /\ [][Next \/ \E t \in Targets : ProvisionWithPartialBucket(t)]_vars

BrokenBucketCleanedOnCompletion ==
    Init /\ [][Next \/ \E p \in PartNums : \E t \in Targets : LeakBucketOnComplete(p, t)]_vars

BrokenOutcomeFinal ==
    Init /\ [][Next \/ RevertOutcome]_vars
====
