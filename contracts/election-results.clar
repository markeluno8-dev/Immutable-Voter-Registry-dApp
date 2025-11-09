;; contracts/election-results.clar
(define-constant ERR-NOT-AUTHORIZED u300)
(define-constant ERR-ELECTION-NOT-FOUND u301)
(define-constant ERR-ELECTION-NOT-CLOSED u302)
(define-constant ERR-ALREADY-PUBLISHED u303)
(define-constant ERR-QUORUM-NOT-MET u304)
(define-constant ERR-INVALID-WINNER u305)

(define-data-var contract-owner principal tx-sender)

(define-map election-results
  uint
  {
    election-id: uint,
    winner-index: uint,
    winner-name: (string-ascii 64),
    total-votes: uint,
    quorum-met: bool,
    quorum-percent: uint,
    required-votes: uint,
    published-at: uint,
    published-by: principal,
    hash-proof: (buff 32)
  }
)

(define-map published-elections uint bool)

(define-read-only (get-result (election-id uint))
  (map-get? election-results election-id)
)

(define-read-only (is-published (election-id uint))
  (default-to false (map-get? published-elections election-id))
)

(define-public (publish-result
    (election-id uint)
    (winner-index uint)
    (winner-name (string-ascii 64))
    (total-votes uint)
    (quorum-percent uint)
    (required-votes uint)
    (hash-proof (buff 32))
  )
  (let (
    (election (unwrap! (contract-call? .election-manager get-election election-id) (err ERR-ELECTION-NOT-FOUND)))
    (current-height block-height)
    (already-published (is-published election-id))
  )
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> current-height (get end-height election)) (err ERR-ELECTION-NOT-CLOSED))
    (asserts! (not already-published) (err ERR-ALREADY-PUBLISHED))
    (asserts! (<= winner-index (- (len (get candidates election)) u1)) (err ERR-INVALID-WINNER))
    
    (let ((quorum-met (>= total-votes required-votes)))
      (asserts! quorum-met (err ERR-QUORUM-NOT-MET))
      
      (map-set election-results election-id
        {
          election-id: election-id,
          winner-index: winner-index,
          winner-name: winner-name,
          total-votes: total-votes,
          quorum-met: true,
          quorum-percent: quorum-percent,
          required-votes: required-votes,
          published-at: current-height,
          published-by: tx-sender,
          hash-proof: hash-proof
        }
      )
      (map-set published-elections election-id true)
      (print { event: "result-published", election-id: election-id, winner: winner-name })
      (ok true)
    )
  )
)

(define-public (force-publish
    (election-id uint)
    (winner-index uint)
    (winner-name (string-ascii 64))
    (total-votes uint)
    (hash-proof (buff 32))
  )
  (let ((election (unwrap! (contract-call? .election-manager get-election election-id) (err ERR-ELECTION-NOT-FOUND))))
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> block-height (get end-height election)) (err ERR-ELECTION-NOT-CLOSED))
    
    (map-set election-results election-id
      {
        election-id: election-id,
        winner-index: winner-index,
        winner-name: winner-name,
        total-votes: total-votes,
        quorum-met: false,
        quorum-percent: u0,
        required-votes: u0,
        published-at: block-height,
        published-by: tx-sender,
        hash-proof: hash-proof
      }
    )
    (map-set published-elections election-id true)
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