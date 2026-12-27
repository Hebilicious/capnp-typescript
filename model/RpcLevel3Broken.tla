---- MODULE RpcLevel3Broken ----
EXTENDS RpcLevel3

DeliverToWrongVat(vat) ==
    /\ provisionState = "provided"
    /\ vat /= expectedRecipient
    /\ provisionState' = "delivered"
    /\ acceptState' = "delivered"
    /\ acceptVat' = vat
    /\ provideQKeyLive' = FALSE
    /\ unauthAccepted' = TRUE
    /\ UNCHANGED <<expectedRecipient, acceptEmbargo, disembargoed, vineLive, duplicateAccepted, prematureVineRelease>>

AllowSecondAccept ==
    /\ acceptState \in {"pending", "delivered"}
    /\ duplicateAccepted' = TRUE
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, vineLive, unauthAccepted, prematureVineRelease>>

DeliverWithoutEmbargo ==
    /\ provisionState = "waitingEmbargo"
    /\ ~disembargoed
    /\ provisionState' = "delivered"
    /\ acceptState' = "delivered"
    /\ provideQKeyLive' = FALSE
    /\ UNCHANGED <<expectedRecipient, acceptVat, acceptEmbargo, disembargoed, vineLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

ReleaseVineEarly ==
    /\ vineLive
    /\ acceptEmbargo
    /\ ~disembargoed
    /\ vineLive' = FALSE
    /\ prematureVineRelease' = TRUE
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptState, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, duplicateAccepted, unauthAccepted>>

LeakProvideKeyOnDelivery ==
    /\ provisionState = "provided"
    /\ acceptState = "none"
    /\ provisionState' = "delivered"
    /\ acceptState' = "delivered"
    /\ acceptVat' = expectedRecipient
    /\ UNCHANGED <<expectedRecipient, acceptEmbargo, disembargoed, provideQKeyLive, vineLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

RevertDelivery ==
    /\ acceptState = "delivered"
    /\ acceptState' = "rejected"
    /\ UNCHANGED <<provisionState, expectedRecipient, acceptVat, acceptEmbargo, disembargoed, provideQKeyLive, vineLive, duplicateAccepted, unauthAccepted, prematureVineRelease>>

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
