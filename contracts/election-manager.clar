;; contracts/election-manager.clar
(define-constant ERR-NOT-AUTHORIZED u200)
(define-constant ERR-ELECTION-NOT-FOUND u201)
(define-constant ERR-ELECTION-EXISTS u202)
(define-constant ERR-INVALID-TIMINGS u203)
(define-constant ERR-ELECTION-CLOSED u204)
(define-constant ERR-ELECTION-NOT-STARTED u205)
(define-constant ERR-VOTER-NOT-ACTIVE u206)
(define-constant ERR-ALREADY-VOTED u207)
(define-constant ERR-INVALID-CANDIDATE u208)
(define-constant ERR-INVALID-QUORUM u209)

(define-data-var contract-owner principal tx-sender)
(define-data-var next-election-id uint u0)

(define-map elections
  uint
  {
    title: (string-ascii 128),
    description: (string-ascii 512),
    start-height: uint,
    end-height: uint,
    candidates: (list 20 (string-ascii 64)),
    quorum-percent: uint,
    creator: principal,
    created-at: uint,
    status: uint
  }
)

(define-map candidate-index uint uint)
(define-map votes { election-id: uint, candidate-index: uint } uint)
(define-map voter-record { election-id: uint, did-hash: (buff 32) } bool)

(define-read-only (get-election (election-id uint))
  (map-get? elections election-id)
)

(define-read-only (get-vote-count (election-id uint) (candidate-index uint))
  (default-to u0 (map-get? votes { election-id: election-id, candidate-index: candidate-index }))
)

(define-read-only (has-voted (election-id uint) (did-hash (buff 32)))
  (default-to false (map-get? voter-record { election-id: election-id, did-hash: did-hash }))
)

(define-public (create-election
    (title (string-ascii 128))
    (description (string-ascii 512))
    (start-height uint)
    (end-height uint)
    (candidates (list 20 (string-ascii 64)))
    (quorum-percent uint)
  )
  (let (
    (election-id (var-get next-election-id))
    (current-height block-height)
  )
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> end-height start-height) (err ERR-INVALID-TIMINGS))
    (asserts! (>= start-height current-height) (err ERR-INVALID-TIMINGS))
    (asserts! (and (>= quorum-percent u1) (<= quorum-percent u100)) (err ERR-INVALID-QUORUM))
    (asserts! (> (len candidates) u0) (err ERR-INVALID-CANDIDATE))
    (map-set elections election-id
      {
        title: title,
        description: description,
        start-height: start-height,
        end-height: end-height,
        candidates: candidates,
        quorum-percent: quorum-percent,
        creator: tx-sender,
        created-at: current-height,
        status: u1
      }
    )
    (var-set next-election-id (+ election-id u1))
    (fold set-candidate-index-iter candidates election-id)
    (ok election-id)
  )
)

(define-private (set-candidate-index-iter (candidate (string-ascii 64)) (election-id uint))
  (let ((index (len (map-get? candidate-index election-id))))
    (map-set candidate-index { election-id: election-id, candidate-index: index } index)
    election-id
  )
)

(define-public (cast-vote
    (election-id uint)
    (did-hash (buff 32))
    (candidate-index uint)
  )
  (let (
    (election (unwrap! (map-get? elections election-id) (err ERR-ELECTION-NOT-FOUND)))
    (current-height block-height)
    (voter-registry-contract (as-contract tx-sender))
  )
    (asserts! (>= current-height (get start-height election)) (err ERR-ELECTION-NOT-STARTED))
    (asserts! (<= current-height (get end-height election)) (err ERR-ELECTION-CLOSED))
    (asserts! (not (has-voted election-id did-hash)) (err ERR-ALREADY-VOTED))
    (try! (contract-call? .voter-registry-v2 mark-voted did-hash election-id))
    (map-set voter-record { election-id: election-id, did-hash: did-hash } true)
    (map-set votes
      { election-id: election-id, candidate-index: candidate-index }
      (+ (get-vote-count election-id candidate-index) u1)
    )
    (ok true)
  )
)

(define-public (close-election (election-id uint))
  (let ((election (unwrap! (map-get? elections election-id) (err ERR-ELECTION-NOT-FOUND))))
    (asserts! (is-eq tx-sender (get creator election)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> block-height (get end-height election)) (err ERR-ELECTION-NOT-CLOSED))
    (map-set elections election-id (merge election { status: u2 }))
    (ok true)
  )
)

(define-public (transfer-ownership (new-owner principal))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (var-set contract-owner new-owner)
    (ok true)
  )
)