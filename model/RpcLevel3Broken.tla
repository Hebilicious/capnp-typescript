---- MODULE RpcLevel3Broken ----
EXTENDS RpcLevel3

DeliverToWrongVat(vat) ==
    /\ provisionState = "provided"
    /\ vat /= expectedRecipient
    /\ provisionState' = "delivered"
    /\ acceptState' = "delivered"
    /\ acceptVat' = vat
    /\ provideQKeyLive' = FALSE
    /\ acceptDeliveries' = acceptDeliveries + 1
    /\ UNCHANGED <<expectedRecipient, acceptEmbargo, disembargoed, vineLive>>

AllowSecondAccept ==
    /\ acceptState = "delivered"
    /\ acceptDeliveries < 2
    /\ acceptDeliveries' = acceptDeliveries + 1
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, vineLive>>

DeliverWithoutEmbargo ==
    /\ provisionState = "waitingEmbargo"
    /\ ~disembargoed
    /\ provisionState' = "delivered"
    /\ acceptState' = "delivered"
    /\ provideQKeyLive' = FALSE
    /\ acceptDeliveries' = acceptDeliveries + 1
    /\ UNCHANGED <<expectedRecipient, acceptVat, acceptEmbargo, disembargoed, vineLive>>

ReleaseVineEarly ==
    /\ vineLive
    /\ provisionState = "waitingEmbargo"
    /\ acceptEmbargo
    /\ ~disembargoed
    /\ vineLive' = FALSE
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, acceptDeliveries>>

LeakProvideKeyOnDelivery ==
    /\ provisionState = "provided"
    /\ acceptState = "none"
    /\ provisionState' = "delivered"
    /\ acceptState' = "delivered"
    /\ acceptVat' = expectedRecipient
    /\ acceptDeliveries' = acceptDeliveries + 1
    /\ UNCHANGED <<expectedRecipient, acceptEmbargo, disembargoed, provideQKeyLive, vineLive>>

RevertDelivery ==
    /\ acceptState = "delivered"
    /\ acceptState' = "rejected"
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, vineLive, acceptDeliveries>>

BrokenRecipientAuthenticated ==
    Init /\ [][Next \/ \E v \in Vats : DeliverToWrongVat(v)]_vars

BrokenNoDuplicateAccept ==
    Init /\ [][Next \/ AllowSecondAccept]_vars

BrokenEmbargoBeforeDelivery ==
    Init /\ [][Next \/ DeliverWithoutEmbargo]_vars

BrokenEmbargoBeforeVineRelease ==
    Init /\ [][Next \/ ReleaseVineEarly]_vars

BrokenProvideKeyCleanedUp ==
    Init /\ [][Next \/ LeakProvideKeyOnDelivery]_vars

BrokenDeliveredNeverReverts ==
    Init /\ [][Next \/ RevertDelivery]_vars
====
