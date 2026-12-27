---- MODULE RpcLevel4 ----
CONSTANTS PartNums, Targets

VARIABLES
    buckets,
    partTarget,
    provisionTarget,
    outcome,
    invalidAccepted

vars == <<buckets, partTarget, provisionTarget, outcome, invalidAccepted>>

Init ==
    /\ buckets = [t \in Targets |-> {}]
    /\ partTarget = [p \in PartNums |-> "none"]
    /\ provisionTarget = "none"
    /\ outcome = "pending"
    /\ invalidAccepted = FALSE

JoinPartArrive(p, t) ==
    /\ outcome = "pending"
    /\ partTarget[p] = "none"
    /\ p \notin buckets[t]
    /\ partTarget' = [partTarget EXCEPT ![p] = t]
    /\ LET nextBucket == buckets[t] \cup {p} IN
       IF nextBucket = PartNums THEN
           /\ provisionTarget' = t
           /\ buckets' = [buckets EXCEPT ![t] = {}]
       ELSE
           /\ buckets' = [buckets EXCEPT ![t] = nextBucket]
           /\ UNCHANGED provisionTarget
    /\ UNCHANGED <<outcome, invalidAccepted>>

JoinPartRejected ==
    /\ outcome = "pending"
    /\ UNCHANGED vars

JoinAccept ==
    /\ outcome = "pending"
    /\ provisionTarget /= "none"
    /\ outcome' = "succeeded"
    /\ provisionTarget' = "none"
    /\ buckets' = [t \in Targets |-> {}]
    /\ UNCHANGED <<partTarget, invalidAccepted>>

JoinFailSplit ==
    /\ outcome = "pending"
    /\ \A p \in PartNums : partTarget[p] /= "none"
    /\ provisionTarget = "none"
    /\ outcome' = "failed"
    /\ buckets' = [t \in Targets |-> {}]
    /\ UNCHANGED <<partTarget, provisionTarget, invalidAccepted>>

JoinCancel ==
    /\ outcome = "pending"
    /\ outcome' = "failed"
    /\ provisionTarget' = "none"
    /\ buckets' = [t \in Targets |-> {}]
    /\ UNCHANGED <<partTarget, invalidAccepted>>

Next ==
    \/ \E p \in PartNums : \E t \in Targets : JoinPartArrive(p, t)
    \/ JoinPartRejected
    \/ JoinAccept
    \/ JoinFailSplit
    \/ JoinCancel

Spec == Init /\ [][Next]_vars

ValidPartsOnly == ~invalidAccepted

EquivalenceSoundness ==
    outcome = "succeeded" => \E t \in Targets : \A p \in PartNums : partTarget[p] = t

ProvisionRequiresAllPartsOnSameTarget ==
    provisionTarget /= "none" => \A p \in PartNums : partTarget[p] = provisionTarget

BucketCleanedOnCompletion ==
    (provisionTarget /= "none" \/ outcome \in {"succeeded", "failed"}) =>
        \A t \in Targets : buckets[t] = {}

OutcomeFinal ==
    [][(outcome \in {"succeeded", "failed"}) => outcome' = outcome]_vars
====
