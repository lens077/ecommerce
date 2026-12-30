# Include once from a service Makefile, after its normal development target.
AIR_MODE ?= file
AIR_CONFIG ?= configs/dev.yml
AIR_LISTEN_ADDR ?=

.PHONY: air
air:
	@AIR_MODE="$(AIR_MODE)" AIR_CONFIG="$(AIR_CONFIG)" AIR_SOURCE_CONFIG="$(AIR_SOURCE_CONFIG)" AIR_LISTEN_ADDR="$(AIR_LISTEN_ADDR)" \
	  ../../tools/air/dev.sh "$(notdir $(CURDIR))" "$(DEV_SERVICE_NAME)"
